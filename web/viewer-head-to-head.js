/* 对手交锋独立页：查询状态、双方选择、概览、执色拆分、筛选、页签、列表与 URL 同步。
 *
 * 只调用 /api/head-to-head* 的按需查询接口，不加载 tournaments_bundle.js；
 * 胜率、统计范围与分类全部由 Python 服务给出，这里只负责状态、呈现和导航。
 */
(function () {
  'use strict';
  const M = window.GoViewerModel;
  const E = M.escape;
  const F = window.GoViewerFlags;
  const DEFAULT_SIZE = 50;
  const SIZE_OPTIONS = [25, 50, 100];
  // URL 参数 → 内部状态字段。只在不同于默认值时写入地址，保证分享地址简短可读。
  const URL_FIELDS = [
    ['a', 'a', ''], ['b', 'b', ''], ['view', 'view', 'games'],
    ['category', 'category', 'all'], ['tournament', 'tournament', ''],
    ['stage', 'stage', 'all'], ['competition', 'competition', 'all'],
    ['a_color', 'color', 'all'], ['from', 'from', ''], ['to', 'to', ''],
    ['result', 'result', 'all'],
    ['exclude', 'exclude', ''], ['exclude_prelim', 'excludePrelim', ''],
  ];
  const state = {
    a: '', b: '', view: 'games', category: 'all', tournament: '', stage: 'all',
    competition: 'all', strict: false, includeUnofficial: true, color: 'all', from: '', to: '', unknown: true,
    result: 'all', sgf: false, page: 1, size: DEFAULT_SIZE,
    exclude: '', excludePrelim: '',
  };
  const dom = {};
  let viewTabs;
  let exportControl = null;
  let requestToken = 0;
  let lastPayload = null;
  let dateTimer = 0;
  const picking = {a: false, b: false};
  const pickerControls = {};
  let restorePickerFocus;

  // -------------------------------------------------------------------------
  // 基础工具
  // -------------------------------------------------------------------------

  const $ = id => document.getElementById(id);

  function rate(value) {
    if (value === null || value === undefined) return '—';
    const percent = value * 100;
    const text = Math.abs(percent - Math.round(percent)) < 0.05
      ? String(Math.round(percent)) : percent.toFixed(1);
    return text + '%';
  }

  function number(value) {
    return (Number(value) || 0).toLocaleString('zh-CN');
  }

  function flag(nationality) {
    return nationality ? F.html(nationality) : '<span class="h2h-flag-empty" aria-hidden="true"></span>';
  }

  function nationName(nationality) {
    return nationality ? F.info(nationality).name : '地区未知';
  }

  function dateText(item) {
    const raw = String(item.date || '').trim();
    return raw || '日期未知';
  }

  function precisionHint(item) {
    if (item.date_precision === 'day') return '';
    if (item.date_precision === 'month' || item.date_precision === 'year') return '日期不确定';
    return String(item.date || '').trim() ? '日期未知' : '';
  }

  function colorLabel(color) {
    return color === 'black' ? '黑' : color === 'white' ? '白' : '黑白未知';
  }

  function editionText(item) {
    const labels = M.matchListLabels(item, item.round_name);
    return labels.smallCompilation ? (labels.tournament || '—')
      : `${item.tournament_short || ''} ${item.edition_label || ''}`.trim();
  }

  // -------------------------------------------------------------------------
  // URL 状态
  // -------------------------------------------------------------------------

  function readUrl() {
    const params = new URLSearchParams(location.search);
    for (const [key, field, fallback] of URL_FIELDS) {
      const value = params.get(key);
      state[field] = value === null ? fallback : value;
    }
    state.includeUnofficial = params.get('include_unofficial') !== '0';
    state.unknown = params.get('include_unknown_date') !== '0';
    state.sgf = params.get('only_with_sgf') === '1';
    state.strict = params.get('strict') === '1';
    const page = Number(params.get('page'));
    state.page = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const size = Number(params.get('page_size'));
    state.size = SIZE_OPTIONS.includes(size) ? size : DEFAULT_SIZE;
  }

  // 用户操作写入一条新历史记录（返回／前进可恢复状态）；服务返回后的规范化
  // （别名解析成规范 ID、页码被夹到末页）只替换当前记录，避免污染历史。
  function writeUrl(push) {
    const url = new URL(location.href);
    for (const [key, field, fallback] of URL_FIELDS) {
      if (state[field] === fallback || state[field] === '' || state[field] === undefined) url.searchParams.delete(key);
      else url.searchParams.set(key, state[field]);
    }
    url.searchParams.delete('include_unofficial');
    if (!state.includeUnofficial) url.searchParams.set('include_unofficial', '0');
    url.searchParams.delete('include_unknown_date');
    if (!state.unknown) url.searchParams.set('include_unknown_date', '0');
    url.searchParams.delete('only_with_sgf');
    if (state.sgf) url.searchParams.set('only_with_sgf', '1');
    url.searchParams.delete('strict');
    if (state.strict) url.searchParams.set('strict', '1');
    url.searchParams.delete('page');
    if (state.page > 1) url.searchParams.set('page', String(state.page));
    url.searchParams.delete('page_size');
    if (state.size !== DEFAULT_SIZE) url.searchParams.set('page_size', String(state.size));
    try {
      history[push ? 'pushState' : 'replaceState'](null, '', url);
    } catch (_) { /* 本地文件协议下忽略 */ }
    syncPlayerLinks();
  }

  function syncPlayerLinks(playerName) {
    const id = state.a || state.b;
    const backPlayer = $('h2hBackPlayer');
    const backPlayerSep = $('h2hBackPlayerSep');
    const allOpponents = $('h2hAllOpponents');
    backPlayer.hidden = allOpponents.hidden = !id;
    if (backPlayerSep) backPlayerSep.hidden = !id;
    if (!id) return;
    const suffix = encodeURIComponent(id) + (state.includeUnofficial ? '' : '&include_unofficial=0');
    backPlayer.href = 'player.html?id=' + suffix;
    if (playerName) backPlayer.textContent = playerName;
    allOpponents.href = 'player-opponents.html?id=' + suffix;
  }

  // -------------------------------------------------------------------------
  // 请求
  // -------------------------------------------------------------------------

  async function api(path, params) {
    const url = new URL(path, location.href);
    for (const [key, value] of Object.entries(params || {})) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
    }
    const cacheMode = window.GO_STATS_DATA_MODE === 'public' ? 'default' : 'no-store';
    const response = await fetch(url, {headers: {Accept: 'application/json'}, cache: cacheMode});
    let payload = null;
    try { payload = await response.json(); } catch (_) { /* 非 JSON 错误页 */ }
    if (!response.ok) {
      const error = new Error((payload && payload.error) || `读取失败（HTTP ${response.status}）`);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    if (!payload || typeof payload !== 'object') throw new Error('读取失败：返回内容不是有效资料。');
    return payload;
  }

  function mainParams() {
    return {
      a: state.a, b: state.b, view: state.view, category: state.category,
      tournament: state.tournament, stage: state.stage, competition: state.view === 'series' ? 'all' : state.competition,
      strict: state.strict, include_unofficial: state.includeUnofficial,
      a_color: state.color, date_from: state.from, date_to: state.to,
      include_unknown_date: state.unknown, result_status: state.result,
      exclude_tournaments: state.exclude, exclude_prelim: state.excludePrelim,
      only_with_sgf: state.sgf, page: state.page, page_size: state.size,
    };
  }

  // -------------------------------------------------------------------------
  // 状态提示
  // -------------------------------------------------------------------------

  function setStatus(message, tone) {
    dom.status.textContent = message || '';
    dom.status.hidden = !message;
    dom.status.dataset.tone = tone || 'info';
  }

  function showBody(visible) {
    dom.body.hidden = !visible;
    dom.score.hidden = !visible;
    dom.summaryDetails.hidden = !visible;
  }

  // -------------------------------------------------------------------------
  // 双方资料栏
  // -------------------------------------------------------------------------

  function playerCard(side, payload) {
    const player = payload || {id: '', name_zh: '', known: false};
    const name = player.name_zh || player.id || '未选择';
    const position = side === 'a' ? '左侧' : '右侧';
    const playerLabel = player.known !== false && player.name_zh ? player.name_zh : `${position}棋手`;
    const changeLabel = state[side] ? `更换${playerLabel}` : `选择棋手（${position}）`;
    const region = player.nationality && F.info(player.nationality);
    const nation = region?.name !== '—' ? region?.name : '';
    const kiin = player.default_kiin || '';
    const meta = nation && nation !== kiin && region?.file && kiin
      ? '<span class="h2h-meta-country">' + E(nation) + ' · </span>' + E(kiin)
      : E(kiin || (region?.file ? nation : ''));
    const link = player.id && player.known !== false
      ? `<a href="player.html?id=${encodeURIComponent(player.id)}" class="h2h-player-link">${E(name)}</a>`
      : `<span class="h2h-player-name">${E(name)}</span>`;
    return `
      <div class="h2h-player-identity">
        ${region?.file || player.default_kiin ? `<span class="h2h-player-flag">${flag(player)}</span>` : ''}
        <strong data-player-name="${side}">${link}${M.currentRankHtml(player, 'profiles')}${window.GoViewerDeceased.badge(player)}</strong>
      </div>
      ${meta ? `<p class="h2h-player-meta">${meta}</p>` : ''}
      <button type="button" class="btn h2h-player-change" data-change="${side}" aria-label="${E(changeLabel)}"
        aria-controls="h2hPicker${side.toUpperCase()}" aria-expanded="${picking[side]}">${state[side] ? '更换' : '选择棋手'}</button>
      <div class="h2h-picker" id="h2hPicker${side.toUpperCase()}" data-picker="${side}" ${picking[side] ? '' : 'hidden'}>
        <label class="h2h-visually-hidden" for="h2hSearch${side.toUpperCase()}">搜索${position}棋手</label>
        <input type="search" id="h2hSearch${side.toUpperCase()}" data-search="${side}"
               placeholder="姓名、原文名或其他写法" autocomplete="off" spellcheck="false"
               role="combobox" aria-expanded="${picking[side] ? 'true' : 'false'}" aria-autocomplete="list"
               aria-controls="h2hOptions${side.toUpperCase()}" aria-activedescendant="">
        <div class="h2h-picker-list" id="h2hOptions${side.toUpperCase()}" role="listbox" aria-label="棋手搜索候选"></div>
      </div>`;
  }

  const selectedProfiles = new Map();
  function renderPlayers(payload) {
    for (const profile of Object.values(payload || {})) {
      if (profile?.known !== false && profile?.name_zh) selectedProfiles.set(profile.id, profile);
    }
    const players = payload || {
      a: state.a ? selectedProfiles.get(state.a) || {name_zh: '—', known: false} : null,
      b: state.b ? selectedProfiles.get(state.b) || {name_zh: '—', known: false} : null,
    };
    const focused = document.activeElement;
    const focusSide = restorePickerFocus || focused?.dataset.change || focused?.dataset.search;
    const currentQuery = focused?.dataset.search ? focused.value : '';
    Object.values(pickerControls).forEach(control => control.destroy());
    dom.playerA.innerHTML = playerCard('a', players.a);
    dom.playerB.innerHTML = playerCard('b', players.b);
    dom.swap.disabled = !state.a && !state.b;
    for (const side of ['a', 'b']) {
      const change = dom[side === 'a' ? 'playerA' : 'playerB'].querySelector(`[data-change="${side}"]`);
      if (change) change.addEventListener('click', () => togglePicker(side));
      const card = side === 'a' ? dom.playerA : dom.playerB;
      const input = card.querySelector('[data-search]');
      pickerControls[side] = window.GoViewerUI.combobox(input, card.querySelector('.h2h-picker-list'), {
        delay: 220, initialActive: true, activeClass: 'active', messageClass: 'h2h-picker-empty',
        fetchItems: async (query, signal) =>
          (await window.GoStatsDataClient.searchComparePlayers(query, 12, {signal})).items || [],
        renderOption: item => playerOption(item, side),
        onSelect: item => chooseOption(side, item),
        onEscape: () => togglePicker(side, false, true),
      });
      if (focusSide === side) {
        if (picking[side] && focused?.dataset.search) {
          input.value = currentQuery;
          input.focus({preventScroll: true});
          if (currentQuery) pickerControls[side].search();
        } else change?.focus({preventScroll: true});
      }
    }
    restorePickerFocus = null;
  }

  function togglePicker(side, open = !picking[side], restoreFocus = false) {
    picking[side] = open;
    const card = side === 'a' ? dom.playerA : dom.playerB;
    const picker = card.querySelector('[data-picker]');
    const button = card.querySelector('[data-change]');
    picker.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    pickerControls[side].hide();
    if (open) {
      const input = card.querySelector('[data-search]');
      input.value = '';
      input.focus();
    } else if (restoreFocus) button.focus();
  }

  function playerOption(item, side) {
    const meta = [nationName(item.nationality), item.default_kiin || '—',
      item.birth_date ? '生日 ' + item.birth_date : null,
      item.romanized && item.romanized !== item.name_zh ? item.romanized : null]
      .filter(Boolean).join(' · ');
    const alias = item.matched_alias ? '<span class="h2h-picker-alias">其他姓名写法：' + E(item.matched_alias) + '</span>' : '';
    return '<button type="button" class="h2h-picker-option" data-pick-player="' + E(item.id) + '" data-side="' + side + '">'
      + '<span class="h2h-picker-flag">' + flag(item) + '</span>'
      + '<span class="h2h-picker-text"><strong>' + E(item.name_zh) + '</strong><small>' + E(meta) + '</small>' + alias + '</span></button>';
  }

  function chooseOption(side, item) {
    if (state[side === 'a' ? 'b' : 'a'] === item.id) {
      setStatus('请选择两名不同棋手。', 'error');
      return false;
    }
    selectedProfiles.set(item.id, item);
    state[side] = item.id;
    state.page = 1;
    restorePickerFocus = side;
    togglePicker(side, false);
    writeUrl(true);
    load();
  }

  // -------------------------------------------------------------------------
  // 概览
  // -------------------------------------------------------------------------

  function resultBar(entries, className) {
    const segments = entries.filter(([, count]) => count > 0).map(([tone, count]) =>
      `<span class="h2h-bar-seg h2h-bar-${tone}" style="flex-grow:${Number(count)}"></span>`);
    return `<span class="${className}" aria-hidden="true">${segments.join('')}</span>`;
  }

  function distinctMonograms(nameA, nameB) {
    const aChars = Array.from(String(nameA || '').trim());
    const bChars = Array.from(String(nameB || '').trim());
    if (!aChars.length || !bChars.length) {
      return {a: aChars[0] || '左', b: bChars[0] || '右', disambiguated: false};
    }
    if (aChars[0] !== bChars[0]) {
      return {a: aChars[0], b: bChars[0], disambiguated: false};
    }
    const maxLen = Math.max(aChars.length, bChars.length);
    for (let i = 1; i < maxLen; i += 1) {
      const ca = aChars[i] || '';
      const cb = bChars[i] || '';
      if (ca === cb) continue;
      const tailA = aChars.slice(i).join('');
      const tailB = bChars.slice(i).join('');
      // 同名带两位年份/数字后缀（如 王硕94 vs 王硕03）
      if (/^\d{2}$/.test(tailA) || /^\d{2}$/.test(tailB)) {
        const labA = /^\d{2}$/.test(tailA) ? tailA : (ca || aChars[aChars.length - 1]);
        const labB = /^\d{2}$/.test(tailB) ? tailB : (cb || bChars[bChars.length - 1]);
        if (labA !== labB) return {a: labA, b: labB, disambiguated: true};
      }
      const labA = ca || aChars[aChars.length - 1];
      const labB = cb || bChars[bChars.length - 1];
      if (labA && labB && labA !== labB) {
        return {a: labA, b: labB, disambiguated: true};
      }
    }
    return {a: '甲', b: '乙', disambiguated: true};
  }

  function recentFormHtml(items, a, b) {
    if (!items.length) return '';
    const mono = distinctMonograms(a, b);
    const latest = items[0].winner_side;
    const firstBreak = latest ? items.findIndex(item => item.winner_side !== latest) : 0;
    const streak = firstBreak < 0 ? items.length : firstBreak;
    const dots = items.slice().reverse().map(item => {
      const winner = item.winner_side === 'a' ? a : item.winner_side === 'b' ? b : '';
      const tone = winner ? item.winner_side : 'nr';
      const glyph = item.winner_side === 'a' ? mono.a : item.winner_side === 'b' ? mono.b : '—';
      const twoCharCls = Array.from(glyph).length > 1 ? ' is-two-char' : '';
      const outcome = winner ? `${winner} 胜` : M.isGenericWin(item.result_text)
        ? item.outcome_label || '—' : item.result_text;
      const tip = [dateText(item), editionText(item), outcome].filter(Boolean).join(' · ');
      return `<span class="recent-form-dot h2h-dot--${tone}${twoCharCls}" role="img" title="${E(tip)}" aria-label="${E(tip)}">${E(glyph)}</span>`;
    }).join('');
    const legendHtml = mono.disambiguated
      ? `<span class="h2h-mono-legend" aria-hidden="true"><b class="h2h-mono-key h2h-dot--a">${E(mono.a)}</b>${E(a)}<span class="h2h-mono-sep">·</span><b class="h2h-mono-key h2h-dot--b">${E(mono.b)}</b>${E(b)}</span>`
      : '';
    return `<div class="h2h-recent-form" aria-label="近期交锋，从旧到新">
      <span class="recent-form-label">近期 ${items.length} 局</span><span class="recent-form-dots">${dots}</span>
      ${streak > 1 ? `<span class="recent-form-streak h2h-streak h2h-dot--${latest}">${E(latest === 'a' ? a : b)} ${streak} 连胜</span>` : ''}
      ${legendHtml}
    </div>`;
  }

  function renderSummary(payload) {
    const {summary, players} = payload;
    const a = players.a.name_zh;
    const b = players.b.name_zh;
    const decided = summary.decided_games;
    const aRate = decided ? summary.a_wins / decided : null;
    const bRate = decided ? summary.b_wins / decided : null;
    const score = `${a} ${number(summary.a_wins)} 胜，${b} ${number(summary.b_wins)} 胜`;
    dom.score.innerHTML = `
      <div class="h2h-score-numbers" role="img" aria-label="${E(score)}">
        <strong class="h2h-score-a">${number(summary.a_wins)}</strong><span>:</span><strong class="h2h-score-b">${number(summary.b_wins)}</strong>
      </div>
      <p class="h2h-score-meta"><span>共 ${number(summary.completed_games)} 局</span>${decided
        ? ` <span class="h2h-score-share">${rate(aRate)} : ${rate(bRate)}</span>` : ''}</p>`;
    const isPublic = Boolean(window.GoStatsDataClient && window.GoStatsDataClient.isPublic);
    const special = [
      ['no_result', '无胜负', '局'], ['other_results', '和棋', '局'], ['forfeits', '含弃权／不战', '局'],
      ['scheduled', '未开赛', '局'],
      ...(!isPublic ? [['pending', '赛果待补', '局'], ['review', '统计待核', '条']] : []),
    ].filter(([key]) => summary[key] > 0).map(([key, label, unit]) =>
      `<li data-special="${key}">${label} ${number(summary[key])} ${unit}</li>`).join('');
    const trend = new URLSearchParams({tab: 'trend', players: [a, b].join(','), system: 'goratings', mode: 'multi-rating'});
    const emptyNote = '<p class="h2h-empty-score">尚无已完成的单局交锋</p>';
    dom.summaryDetails.innerHTML = `
      ${resultBar([['a', summary.a_wins], ['b', summary.b_wins]], 'h2h-bar')}
      ${summary.completed_games ? '' : emptyNote}
      ${special ? `<ul class="h2h-special" aria-label="其他交锋记录">${special}</ul>` : ''}
      <div class="h2h-summary-footer">
        ${recentFormHtml(payload.recent_games || [], a, b)}
        <details class="h2h-method">
          <summary>口径 <span aria-hidden="true">ⓘ</span></summary>
          <p>勾选「包含非正式对局」时，比分和黑白胜负统计一并计入这些对局，不改变棋手生涯战绩。胜率以双方胜局之和为分母；和棋、无胜负不计入。</p>
        </details>
        <a class="h2h-trend-link" href="ratings.html?${E(trend.toString())}">等级分走势对比 <span aria-hidden="true">→</span></a>
      </div>`;
  }

  function playerColorLabel(key, player) {
    return ['black', 'white'].includes(key) ? `${player}执${colorLabel(key)}` : colorLabel(key);
  }

  function renderColors(payload) {
    const groups = (payload.color_breakdown || []).filter(group => group.key !== 'unknown' || group.games > 0);
    const a = payload.players.a.name_zh;
    const b = payload.players.b.name_zh;
    const showNoResult = groups.some(group => group.no_result > 0);
    const showOther = groups.some(group => group.other_results > 0);
    const compact = [];
    const rows = groups.map(group => {
      const decided = group.a_wins + group.b_wins;
      const share = count => decided ? rate(count / decided) : '—';
      const wins = count => `${number(count)}（${share(count)}）`;
      const bar = resultBar([['a', group.a_wins], ['b', group.b_wins], ['nr', group.no_result], ['other', group.other_results]], 'h2h-mini-bar');
      const side = (position, color, count) => {
        const stone = color ? `<span class="h2h-stone h2h-stone-${color}">${colorLabel(color)}</span>` : '';
        return `<div class="h2h-split-side h2h-split-${position}">
          ${stone}<strong>${number(count)}胜</strong><span class="h2h-split-rate">${share(count)}</span>
        </div>`;
      };
      const black = group.key === 'black';
      const unknown = group.key === 'unknown';
      const extras = [
        group.no_result && `无胜负 ${number(group.no_result)} 局`,
        group.other_results && `和棋 ${number(group.other_results)} 局`,
      ].filter(Boolean);
      compact.push(`<li>
        ${side('a', unknown ? null : group.key, group.a_wins)}
        <span class="h2h-split-total">${unknown ? '黑白未知<br>' : ''}${number(group.games)} 局</span>
        ${side('b', unknown ? null : black ? 'white' : 'black', group.b_wins)}
        ${bar}
        ${extras.length ? `<span class="h2h-split-extra">${extras.join(' · ')}</span>` : ''}
      </li>`);
      return `<tr data-color-group="${group.key}">
        <th scope="row">${E(playerColorLabel(group.key, a))}</th>
        <td class="h2h-color-games">${number(group.games)}</td>
        <td class="h2h-color-bar-cell">${bar}</td>
        <td class="h2h-color-result">${wins(group.a_wins)}</td>
        <td class="h2h-color-result">${wins(group.b_wins)}</td>
        ${showNoResult ? `<td class="h2h-color-result">${number(group.no_result)}</td>` : ''}
        ${showOther ? `<td class="h2h-color-result">${number(group.other_results)}</td>` : ''}
      </tr>`;
    }).join('');
    dom.colors.innerHTML = `
      <h2 id="h2hColorsTitle">黑白胜负统计</h2>
      <div class="h2h-split">
        <div class="h2h-split-names"><strong class="h2h-score-a">${E(a)}</strong><strong class="h2h-score-b">${E(b)}</strong></div>
        <ul>${compact.join('')}</ul>
      </div>
      <div class="h2h-table-wrap" tabindex="0" role="region" aria-labelledby="h2hColorsTitle">
        <table class="h2h-table h2h-color-table data-table" aria-labelledby="h2hColorsTitle">
          <thead><tr><th scope="col">黑白</th><th scope="col">局数</th><th scope="col">比例</th>
            <th scope="col" class="h2h-color-result h2h-color-win-heading">${E(a)} 胜</th><th scope="col" class="h2h-color-result h2h-color-win-heading">${E(b)} 胜</th>
            ${showNoResult ? '<th scope="col" class="h2h-color-result">无胜负</th>' : ''}
            ${showOther ? '<th scope="col" class="h2h-color-result">和棋</th>' : ''}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${groups.some(group => group.key === 'unknown') ? `<p class="h2h-color-note">未记录黑白的对局单独计入“${E(colorLabel('unknown'))}”。</p>` : ''}`;
  }

  // -------------------------------------------------------------------------
  // 筛选
  // -------------------------------------------------------------------------

  function fillSelect(select, entries, value, label) {
    if (!select) return;
    select.innerHTML = entries.map(item =>
      `<option value="${E(item.key)}">${E(item.label)}</option>`).join('');
    select.value = entries.some(item => item.key === value) ? value : (entries[0]?.key || '');
    select.setAttribute('aria-label', label);
  }

  function syncFilters(payload) {
    const facets = payload.facets || {};
    const categories = [{key: 'all', label: '全部赛事'}].concat((facets.categories || []).map(item => ({
      key: item.key, label: `${item.label}（${number(item.games)}）`,
    })));
    fillSelect(dom.category, categories, state.category, '赛事类别');

    const tournaments = [{key: '', label: '全部赛事'}].concat((facets.tournaments || []).map(item => ({
      key: item.id, label: `${item.short_name || item.name_zh}（${number(item.games)}）`,
    })));
    fillSelect(dom.tournament, tournaments, state.tournament, '赛事');
    if (state.tournament && !tournaments.some(item => item.key === state.tournament)) {
      state.tournament = '';
      dom.tournament.value = '';
    }

    fillSelect(dom.stage, [{key: 'all', label: '全部赛段'}].concat((facets.stages || []).map(item => ({
      key: item.key, label: `${item.label}（${number(item.games)}）`,
    }))), state.stage, '赛段');

    const seriesView = state.view === 'series';
    const competitionOptions = seriesView ? [{key: 'all', label: '个人番棋'}]
      : [{key: 'all', label: '个人与团体'}].concat((facets.competitions || []).map(item => ({
        key: item.key, label: `${item.label}（${number(item.games)}）`,
      })));
    fillSelect(dom.competition, competitionOptions, seriesView ? 'all' : state.competition, '赛事范围');

    fillSelect(dom.color, [{key: 'all', label: '全部'}].concat((facets.colors || []).map(item => ({
      key: item.key, label: playerColorLabel(item.key, payload.players.a.name_zh),
    }))), state.color, '黑白');

    fillSelect(dom.result, [{key: 'all', label: '全部结果'}].concat((facets.result_filters || []).map(item => ({
      key: item.key, label: item.label,
    }))), state.result, '结果筛选');

    dom.from.value = state.from;
    dom.to.value = state.to;
    dom.includeUnofficial.checked = state.includeUnofficial;
    dom.unknown.checked = state.unknown;
    if (dom.sgf) dom.sgf.checked = state.sgf;
    if (dom.strict) dom.strict.checked = state.strict;

    // 个人番棋不继承单局棋色、赛段、团体或棋谱筛选。
    for (const control of [dom.competition, dom.color, dom.stage, dom.result, dom.sgf]) {
      if (control) control.disabled = seriesView;
    }
    dom.listHint.textContent = seriesView
      ? '番棋记录按赛事和日期筛选；黑白、赛段及单局结果筛选不适用。'
      : '结果与“仅看有棋谱”仅筛选下方列表，不影响上方总战绩。';
    const notes = [];
    if (state.exclude || state.excludePrelim) {
      const count = state.exclude ? state.exclude.split(',').length : 0;
      notes.push(`对比筛选已排除${[count ? `${count} 项赛事` : '', state.excludePrelim ? '预选赛' : ''].filter(Boolean).join('和')}。`);
    }
    dom.filterNote.textContent = notes.join(' ');
    dom.filterNote.hidden = !notes.length;
    const presetBar = document.getElementById('h2hQuickPresets');
    const recent3yFrom = String(new Date().getFullYear() - 2);
    if (presetBar) {
      const isAll = state.category === 'all' && !state.tournament && state.stage === 'all'
        && state.competition === 'all' && !state.strict && state.color === 'all' && !state.from && !state.to
        && state.includeUnofficial && state.unknown && state.result === 'all' && !state.sgf && !state.exclude && !state.excludePrelim;
      presetBar.querySelectorAll('[data-h2h-preset]').forEach(btn => {
        const key = btn.dataset.h2hPreset;
        const active = key === 'all' ? isAll
          : key === 'world' ? state.category === 'world'
          : key === 'recent3y' ? state.from === recent3yFrom && !state.to
          : key === 'sgf' ? Boolean(state.sgf) : false;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
        if (key === 'sgf') btn.disabled = seriesView;
      });
    }
    syncFilterPills(recent3yFrom);
  }

  function selectedOptionText(select, value) {
    if (!select) return value;
    const opt = [...select.options].find(o => o.value === value);
    return opt ? opt.textContent.replace(/（[\d,]+）$/, '').trim() : value;
  }

  function syncFilterPills(recent3yFrom) {
    const pills = [];
    if (state.category !== 'all') pills.push({key: 'category', label: `类别：${selectedOptionText(dom.category, state.category)}`});
    if (state.stage !== 'all') pills.push({key: 'stage', label: `赛段：${selectedOptionText(dom.stage, state.stage)}`});
    if (state.competition !== 'all') pills.push({key: 'competition', label: `范围：${selectedOptionText(dom.competition, state.competition)}`});
    if (!state.includeUnofficial) pills.push({key: 'includeUnofficial', label: '仅正式对局'});
    if (state.strict) pills.push({key: 'strict', label: '严格口径'});
    if (state.color !== 'all') pills.push({key: 'color', label: `黑白：${selectedOptionText(dom.color, state.color)}`});
    if (state.from || state.to) {
      const isRecent3y = state.from === recent3yFrom && !state.to;
      if (!isRecent3y) {
        pills.push({key: 'dates', label: `日期：${state.from || '…'} ~ ${state.to || '…'}`});
      }
    }
    if (!state.unknown) pills.push({key: 'unknown', label: '不含未知日期'});
    if (state.result !== 'all') pills.push({key: 'result', label: `结果：${selectedOptionText(dom.result, state.result)}`});

    const isOpen = dom.filterBody.classList.contains('h2h-filters-open');
    dom.filterToggle.setAttribute('aria-expanded', String(isOpen));
    // 手机端赛事选择随面板收起，其他条件已有可见标签或快捷键。
    const count = window.GoViewerUI.mobile.matches
      ? (state.tournament ? ' · 1' : '') : (pills.length ? ` (${pills.length})` : '');
    dom.filterToggle.textContent = isOpen ? '收起筛选' : '更多筛选' + count;

    if (!dom.activePills) return;
    if (!pills.length) {
      dom.activePills.hidden = true;
      dom.activePills.innerHTML = '';
      return;
    }
    dom.activePills.hidden = false;
    dom.activePills.innerHTML = pills.map(p =>
      `<button type="button" class="h2h-active-pill" data-h2h-clear="${E(p.key)}" title="点击清除此筛选">${E(p.label)} ${window.GoViewerIcons.svg('x', {className: 'chip-close-icon'})}</button>`
    ).join('');
  }

  // -------------------------------------------------------------------------
  // 逐局列表
  // -------------------------------------------------------------------------

  function gameRow(item, payload) {
    const isPublic = Boolean(window.GoStatsDataClient && window.GoStatsDataClient.isPublic);
    const a = payload.players?.a || {};
    const b = payload.players?.b || {};
    const colorText = item.color_a === 'black' ? `${a.name_zh || ''}执黑`
      : item.color_a === 'white' ? `${a.name_zh || ''}执白` : '黑白未知';
    const winner = item.winner_side === 'a' ? a : item.winner_side === 'b' ? b : null;
    const withFlag = (player, label) => player?.id
      ? '<span class="h2h-game-player">' + F.html(player, item) + E(label) + '</span>'
      : E(label);
    const review = !isPublic && item.outcome === 'review'
      ? `<p class="h2h-review">待核：${E((item.review_labels || []).join('；') || '需人工确认')}</p>` : '';
    const protect = !isPublic && item.protected
      ? '<span class="h2h-badge h2h-badge-protect" title="已锁定记录，按现有赛果展示">保留</span>' : '';
    const detail = M.winText({...item, result_detail: item.result_text || item.result_detail});
    const genericWin = M.isGenericWin(detail);
    const result = ['win', 'forfeit'].includes(item.outcome)
      ? (!detail || genericWin ? (item.result_method_label || '—') : detail)
      : ['double_loss', 'no_result', 'scheduled', 'pending', 'review'].includes(item.outcome)
        ? item.outcome_label : (detail || item.outcome_label || '—');
    const reviewDetail = item.outcome === 'review' && detail && detail !== result && !genericWin
      ? `<small>${E(detail)}</small>` : '';
    const edition = window.GoViewerUI.match.href(item.edition_id, item.match_id);
    const sgfHref = `${edition}&amp;tab=sgf`;
    const dateHint = precisionHint(item);
    return `<tr role="row" data-match-id="${E(item.match_id)}" data-edition-id="${E(item.edition_id)}" data-outcome="${E(item.outcome)}">
      <td role="cell" data-label="日期" class="h2h-date"><span class="h2h-date-value">${E(dateText(item))}</span>${dateHint ? `<small>${E(dateHint)}</small>` : ''}</td>
      <td role="cell" class="match-event" data-label="赛事／届次"><a href="tournaments.html?ed=${encodeURIComponent(item.edition_id)}">${E(editionText(item))}</a>${M.unofficialBadge(item.category, item.statistics_scope, item.match_id)}${M.cwaRatingBadge(item.cwa_rated)}
        <small>${E(item.edition_year_label || '')}年${item.category_label ? ` · ${E(item.category_label)}` : ''}${item.is_team ? ' · 团体赛' : ''}</small></td>
      <td role="cell" class="match-round" data-label="轮次"><span>${E(M.hideRoundParticipantCount(M.matchListLabels(item, item.round_name).round) || '—')}</span><small>${E(item.stage_label || '')}</small></td>
      <td role="cell" class="match-color" data-label="黑白"><span class="h2h-color-cell" title="${E(colorText)}"><span class="h2h-stone h2h-stone-${item.color_a || 'none'}" aria-hidden="true"></span><span class="h2h-color-label">${E(colorText)}</span></span></td>
      <td role="cell" class="match-winner" data-label="胜者"><span class="h2h-winner-${item.winner_side || 'none'}">${withFlag(winner, winner?.name_zh || '—')}</span></td>
      <td role="cell" class="match-result" data-label="赛果"><span class="h2h-status-chip h2h-status-${E(item.outcome)}">${E(result)}</span>${reviewDetail}${protect}</td>
      <td role="cell" data-label="操作" class="h2h-actions">
        ${item.has_sgf
          ? `<a class="btn h2h-btn-sgf" href="${sgfHref}" data-sgf-link="1">棋谱</a>`
          : ''}
        <a class="btn" href="${edition}">查看赛事</a>
      </td>
    </tr>${review ? `<tr role="row" class="h2h-review-row"><td role="cell" colspan="7">${review}</td></tr>` : ''}`;
  }

  function renderGamesMarkup(items, payload) {
    if (!items.length) return '';
    return `<div class="h2h-table-wrap" tabindex="0" role="region" aria-label="逐局交锋记录，可横向滚动">
      <table role="table" class="mobile-game-table h2h-table h2h-games-table data-table">
        <caption class="h2h-visually-hidden">逐局交锋记录，最新在前</caption>
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">日期</th><th role="columnheader" scope="col">赛事／届次</th><th role="columnheader" scope="col">轮次</th>
          <th role="columnheader" scope="col">黑白</th><th role="columnheader" scope="col">胜者</th><th role="columnheader" scope="col">赛果</th><th role="columnheader" scope="col">操作</th></tr></thead>
        <tbody role="rowgroup">${items.map(item => gameRow(item, payload)).join('')}</tbody>
      </table></div>`;
  }

  function renderGames(payload) {
    const items = payload.items || [];
    if (!items.length) {
      dom.listBody.innerHTML = `<p class="h2h-empty">${
        (payload.pagination && payload.pagination.list_filtered)
          ? '当前筛选下暂无记录，上方总战绩不受列表筛选影响。'
          : '当前范围内暂无双方交锋记录。'}</p>`;
      return;
    }
    dom.listBody.innerHTML = renderGamesMarkup(items, payload);
  }

  // -------------------------------------------------------------------------
  // 番棋记录
  // -------------------------------------------------------------------------

  function seriesOverview(summary, a, b) {
    if (!summary) return '';
    const total = summary.total || 0;
    const isPublic = Boolean(window.GoStatsDataClient && window.GoStatsDataClient.isPublic);
    const detail = [
      summary.draws ? number(summary.draws) + ' 场战平' : '',
      summary.scheduled ? number(summary.scheduled) + ' 场未开赛' : '',
      summary.in_progress ? number(summary.in_progress) + ' 场进行中' : '',
      summary.unresolved ? number(summary.unresolved) + (isPublic ? ' 场待定' : ' 场胜负待核') : '',
    ].filter(Boolean).join(' · ');
    return `<section class="h2h-series-summary" aria-labelledby="h2hSeriesSummaryTitle">
      <div class="h2h-series-summary-head"><h3 id="h2hSeriesSummaryTitle">番棋交锋战绩</h3><span>共 ${number(total)} 场</span></div>
      <div class="h2h-series-tally" aria-label="${E(a)}胜${number(summary.left_wins)}场，${E(b)}胜${number(summary.right_wins)}场">
        <div data-side="a"><span>${E(a)}</span><strong>${number(summary.left_wins)}</strong><small>胜</small></div>
        <span class="h2h-series-separator" aria-hidden="true">:</span>
        <div data-side="b"><span>${E(b)}</span><strong>${number(summary.right_wins)}</strong><small>胜</small></div>
      </div>
      ${detail ? `<p>${E(detail)}</p>` : ''}
    </section>`;
  }

  function seriesCard(entry, a, b) {
    const isPublic = Boolean(window.GoStatsDataClient && window.GoStatsDataClient.isPublic);
    const winner = entry.winner_side === 'a' ? a : entry.winner_side === 'b' ? b : '';
    const pairedScore = Number.isInteger(entry.left_score) && Number.isInteger(entry.right_score);
    const oldScore = Object.hasOwn(entry, 'left_score') ? '' : entry.declared_score;
    const seriesLabels = {draw: '战平', scheduled: '未开赛', in_progress: '进行中'};
    const status = entry.winner_confirmed && winner ? winner + ' 胜' : (seriesLabels[entry.series_outcome] || (isPublic ? '待定' : '胜负待核'));
    const gamesLink = 'tournaments.html?ed=' + encodeURIComponent(entry.edition_id);
    const sample = entry.sample_match_id ? '&amp;match=' + encodeURIComponent(entry.sample_match_id) : '';
    const rounds = Array.isArray(entry.game_results) ? entry.game_results : [];
    const gameLabels = {left_win: a + '胜', right_win: b + '胜', draw: '和棋', no_result: '无胜负',
      scheduled: '未开赛', pending: isPublic ? '待定' : '赛果待补', unknown: isPublic ? '待定' : '待核'};
    const gameSides = {left_win: 'a', right_win: 'b'};

    const sequence = rounds.map(g => {
      const label = g.match_id === null ? '未收录' : (gameLabels[g.outcome] || (isPublic ? '待定' : '待核'));
      const roundLabel = g.ordinal ? '第' + number(g.ordinal) + '局' : (isPublic ? '局次不详' : '局次未载');
      const inner = `<small>${E(roundLabel)}${g.date ? ' · ' + E(g.date) : ''}</small><strong>${E(label)}</strong>`;
      return `<li data-outcome="${E(g.outcome)}" data-side="${gameSides[g.outcome] || ''}">${g.match_id
        ? `<a href="${gamesLink}&amp;match=${encodeURIComponent(g.match_id)}">${inner}</a>` : `<span>${inner}</span>`}</li>`;
    }).join('');
    const subtitle = [M.hideRoundParticipantCount(M.matchListLabels(entry, entry.round_name).round),
      entry.finals_type, entry.date_label].filter(Boolean).join(' · ');
    const scoreHelp = pairedScore ? a + ' ' + entry.left_score + ' 比 ' + entry.right_score + ' ' + b
      : oldScore || (entry.series_outcome === 'scheduled' ? '未开赛'
        : entry.series_outcome === 'in_progress' ? '番棋进行中' : (isPublic ? '总比分待定' : '总比分待核'));

    return `<article class="h2h-series" data-series-id="${E(entry.series_id)}">
      <header>
        <div class="h2h-series-heading">
          <h3><a href="${gamesLink}${sample}">${E(editionText(entry))}</a></h3>
          <p class="h2h-series-meta">${E(subtitle)}</p>
        </div>
        <div class="h2h-series-score">
          <span class="h2h-series-score-label">总比分</span>
          <strong data-series-score aria-label="${E(scoreHelp)}" title="${E(scoreHelp)}">${pairedScore
            ? `<span class="h2h-score-a">${entry.left_score}</span><span aria-hidden="true">:</span><span class="h2h-score-b">${entry.right_score}</span>`
            : E(oldScore || '—')}</strong>
          <small data-series-winner>${E(status)}${!isPublic && entry.protected ? ' · 含保留记录' : ''}</small>
        </div>
      </header>
      ${sequence ? `<ol class="h2h-series-sequence" aria-label="按局次排列的胜负">${sequence}</ol>`
        : `<p class="h2h-series-note">${entry.game_ids?.length ? '逐局顺序未加载' : '仅有番棋汇总，暂无逐局记录'}</p>`}
      <footer class="h2h-series-actions">
        ${entry.sample_sgf ? `<a class="btn" href="${gamesLink}${sample}&amp;tab=sgf" data-sgf-link="1">棋谱</a>` : ''}
        <button type="button" class="btn h2h-series-goto" data-games-tournament="${E(entry.tournament_id)}">查看逐局交锋</button>
      </footer>
    </article>`;
  }

  function renderSeriesMarkup(items, payload) {
    const a = payload.players?.a?.name_zh || '左侧棋手';
    const b = payload.players?.b?.name_zh || '右侧棋手';
    const overview = seriesOverview(payload.series_summary, a, b);
    if (!items.length) return overview;
    return overview + `<div class="h2h-series-list">${items.map(entry => seriesCard(entry, a, b)).join('')}</div>`;
  }

  function renderSeries(payload) {
    const items = payload.items || [];
    const a = payload.players?.a?.name_zh || '左侧棋手';
    const b = payload.players?.b?.name_zh || '右侧棋手';
    const overview = seriesOverview(payload.series_summary, a, b);
    if (!items.length) {
      dom.listBody.innerHTML = overview + '<p class="h2h-empty">当前范围内暂无番棋记录。</p>';
      return;
    }
    dom.listBody.innerHTML = renderSeriesMarkup(items, payload);
    dom.listBody.querySelectorAll('[data-games-tournament]').forEach(button => {
      button.addEventListener('click', () => {
        state.view = 'games';
        state.tournament = button.dataset.gamesTournament || '';
        state.page = 1;
        writeUrl(true);
        load();
      });
    });
  }

  // -------------------------------------------------------------------------
  // 分页与说明
  // -------------------------------------------------------------------------

  function renderPager(payload) {
    const pagination = payload.pagination || {page: 1, pages: 1, total: 0};
    const total = pagination.total || 0;
    const navigate = page => { state.page = page; writeUrl(true); load(); };
    window.GoViewerUI.pager.render(dom.pager, {
      ...pagination, total, pageSize: state.size, pageSizes: SIZE_OPTIONS,
      hideSingle: true,
      ids: {prev: 'h2hPrev', next: 'h2hNext', size: 'h2hPageSize'},
      classes: {info: 'h2h-page-info', size: 'h2h-page-size'},
      labels: {
        sizeSuffix: '条',
        info: (page, pages) => `第 ${page} / ${pages} 页 · 共 ${number(total)} ${state.view === 'series' ? '场番棋' : '局'}${pagination.list_filtered ? '（列表筛选后）' : ''}`,
      },
      onPageChange: navigate,
      onPageSizeChange(size) { state.size = size; navigate(1); },
    });
  }

  function renderNotes(payload) {
    const coverage = payload.coverage || {};
    const notes = coverage.notes || [];
    const list = notes.map(note => `<li data-note="${E(note.key)}"><strong>${E(note.label)}：${number(note.count)}</strong>
      <span>${E(note.detail)}</span></li>`).join('');
    const unoffParts = [];
    if (coverage.unofficial_counted) unoffParts.push(`计入官方战绩的非正式对局 ${number(coverage.unofficial_counted)} 局`);
    if (coverage.unofficial_uncounted) unoffParts.push(`仅在本页计入交锋统计、不计生涯战绩的非正式对局 ${number(coverage.unofficial_uncounted)} 局`);
    const unoffText = unoffParts.length ? `含${unoffParts.join('、')}。`
      : coverage.unofficial ? `含非正式对局 ${number(coverage.unofficial)} 局。` : '';
    dom.notes.innerHTML = `
      <h2 id="h2hNotesTitle">资料说明</h2>
      <p class="h2h-section-note">${unoffText}胜率按有胜负的对局计算；番棋总比分单列。</p>
      ${list ? `<ul class="h2h-note-list">${list}</ul>` : ''}`;
  }

  // -------------------------------------------------------------------------
  // 主流程
  // -------------------------------------------------------------------------

  function buildExportFilterTags(payload, selected) {
    // Use the scope accepted by the server. Series and game summaries can
    // share an image while using different stage and color filters.
    const scope = payload.scope;
    const series = payload.view === 'series';
    const tags = [];
    const games = [];
    const list = [];
    if (scope.category !== 'all') tags.push(scope.category_label);
    if (scope.tournament) tags.push(selectedOptionText(dom.tournament, scope.tournament));
    const excluded = scope.exclude_tournaments || [];
    if (excluded.length) {
      const names = excluded.map(id => selectedOptionText(dom.tournament, id));
      const showNames = names.length <= 3 && names.every((name, i) => name !== excluded[i]);
      tags.push(`已排除${showNames ? names.join('、') : excluded.length + '项赛事'}`);
    }
    if (scope.exclude_prelim) tags.push('不含预选赛');
    if (scope.competition !== 'all') tags.push(scope.competition_label);
    if (scope.strict) tags.push('严格口径');
    if (scope.date_from || scope.date_to) tags.push(`${scope.date_from || '不限'} 至 ${scope.date_to || '不限'}`);
    if (!scope.include_unknown_date) tags.push('不含未知日期');
    if (!scope.include_unofficial) games.push('仅正式对局');
    if (scope.stage !== 'all') games.push(scope.stage_label);
    if (scope.a_color !== 'all') games.push(playerColorLabel(scope.a_color, payload.players.a.name_zh));
    if (!series) {
      tags.push(...games);
      if (selected.list && scope.result_status !== 'all') {
        const side = {a_win: 'a', b_win: 'b'}[scope.result_status];
        list.push(side ? payload.players[side].name_zh + '胜' : scope.result_status_label);
      }
      if (selected.list && scope.only_with_sgf) list.push('仅看有棋谱');
    } else if (selected.summary || selected.colors) {
      if (games.length) tags.push(`单局统计：${games.join('、')}`);
    }
    return {tags, list};
  }

  async function fetchExportItems(payload, maxItems) {
    const pageSize = 100;
    const total = payload.pagination.total;
    const params = {...mainParams(), tournament: payload.scope.tournament, page_size: pageSize};
    const items = [];
    if (total > maxItems) throw new Error('请缩小筛选范围后导出。');
    for (let page = 1; items.length < total; page++) {
      const next = await api('api/head-to-head', {...params, page});
      if (lastPayload !== payload) return [];
      if (next.pagination?.total !== total || next.pagination.page !== page ||
          next.items?.length !== Math.min(pageSize, total - items.length)) {
        throw new Error('交锋记录已变化，请刷新后重新导出。');
      }
      items.push(...next.items);
    }
    return items;
  }

  function applyPayload(payload) {
    state.page = payload.pagination?.page || state.page;
    state.size = payload.pagination?.page_size || state.size;
    // 已审核别名解析为规范 ID：地址与后续请求都使用规范 ID，原记录不改写。
    if (payload.players?.a?.id && payload.players.a.id !== state.a) state.a = payload.players.a.id;
    if (payload.players?.b?.id && payload.players.b.id !== state.b) state.b = payload.players.b.id;
    writeUrl(false);
    syncPlayerLinks(payload.players?.a?.name_zh || payload.players?.b?.name_zh);
    renderPlayers(payload.players);
    renderSummary(payload);
    renderColors(payload);
    syncFilters(payload);
    renderPager(payload);
    renderNotes(payload);
    if (state.view === 'series') renderSeries(payload); else renderGames(payload);
    const selected = dom.tabs.querySelector('[data-view="' + state.view + '"]');
    viewTabs.set(selected);
    for (const tab of dom.tabs.querySelectorAll('[role="tab"]')) tab.classList.toggle('active', tab === selected);
    $('h2hList').setAttribute('aria-labelledby', selected.id);
    showBody(true);
    lastPayload = payload;
    exportControl?.sync();
    const summary = payload.summary || {};
    const total = payload.pagination?.total || 0;
    const seriesTotal = payload.coverage?.series_total || 0;
    if (!total && !summary.total_games && !seriesTotal) {
      setStatus(state.includeUnofficial ? '暂无双方交锋记录，可更换棋手或放宽筛选范围。'
        : '当前范围内暂无正式交锋。', 'empty');
    } else if (!total && payload.pagination?.list_filtered) {
      setStatus('当前筛选下暂无记录，上方总战绩不受列表筛选影响。', 'empty');
    } else if (!total && state.view === 'games' && !summary.total_games && seriesTotal) {
      setStatus('暂无逐局记录，可切换至“番棋记录”查看总比分。', 'info');
    } else if (!total && state.view === 'series') {
      setStatus('当前范围内暂无番棋记录。', 'info');
    } else {
      setStatus('');
    }
    document.title = `${payload.players.a.name_zh} 对 ${payload.players.b.name_zh} · 对手交锋 · 经纬·WeiqiStats`;
  }

  function invalidateResults() {
    clearTimeout(dateTimer);
    requestToken++;
    lastPayload = null;
    exportControl?.sync();
  }

  async function load() {
    invalidateResults();
    const token = requestToken;
    dom.retry?.remove();
    dom.retry = null;
    if (!state.a || !state.b) {
      const id = state.a || state.b;
      if (id && !selectedProfiles.has(id)) {
        try {
          const {player} = await window.GoStatsDataClient.player(id, {page_size: 1});
          if (player?.name_zh) selectedProfiles.set(id, player);
        } catch (_) { /* 资料不可用时仍可更换棋手 */ }
        if (token !== requestToken) return;
      }
      renderPlayers(null);
      showBody(false);
      syncPlayerLinks();
      exportControl?.sync();
      setStatus(state.a || state.b ? '已固定一名棋手，请选择另一名棋手后查看双方交锋。'
        : '选择两名棋手后查看双方交锋；也可以从棋手资料页进入。', 'info');
      return;
    }
    if (state.a === state.b) {
      showBody(false);
      exportControl?.sync();
      setStatus('请选择两名不同棋手。', 'error');
      return;
    }
    setStatus('加载中…', 'loading');
    dom.body.setAttribute('aria-busy', 'true');
    try {
      const payload = await api('api/head-to-head', mainParams());
      if (token !== requestToken) return;
      applyPayload(payload);
    } catch (error) {
      if (token !== requestToken) return;
      lastPayload = null;
      showBody(false);
      exportControl?.sync();
      const which = error.payload && error.payload.which;
      if (error.status === 404) {
        setStatus(`未找到${which === 'b' ? '右侧' : which === 'a' ? '左侧' : '该'}棋手，请重新选择。`, 'error');
      } else if (error.status === 400) {
        const isPublic = Boolean(window.GoStatsDataClient && window.GoStatsDataClient.isPublic);
        setStatus(isPublic ? '请求参数不正确，请调整筛选条件。' : (error.message || '请求参数不正确，请调整筛选条件。'), 'error');
      } else {
        setStatus('无法连接服务，请稍后重试。', 'error');
      }
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn';
      retry.id = 'h2hRetry';
      retry.textContent = '重试';
      retry.addEventListener('click', load);
      dom.status.after(retry);
      dom.retry = retry;
    } finally {
      if (token === requestToken) dom.body.removeAttribute('aria-busy');
    }
  }

  function switchView(view) {
    if (state.view === view) return;
    state.view = view;
    state.page = 1;
    writeUrl(true);
    load();
  }

  function bindControls() {
    dom.swap.addEventListener('click', () => {
      if (!state.a && !state.b) return;
      [state.a, state.b] = [state.b, state.a];
      // 交换双方时保留范围，但把 A 执黑／A 执白互换，保留原来的执色记录集合。
      if (state.color === 'black') state.color = 'white';
      else if (state.color === 'white') state.color = 'black';
      state.page = 1;
      writeUrl(true);
      load();
    });
    viewTabs = window.GoViewerUI.tabs(dom.tabs, {onActivate: tab => switchView(tab.dataset.view)});
    viewTabs.set(dom.tabs.querySelector('[data-view="' + state.view + '"]'));
    window.GoViewerUI.mobile.addEventListener('change', () => syncFilterPills(String(new Date().getFullYear() - 2)));
    dom.filterToggle.addEventListener('click', () => {
      dom.filterBody.classList.toggle('h2h-filters-open');
      syncFilterPills(String(new Date().getFullYear() - 2));
    });
    if (dom.activePills) {
      dom.activePills.addEventListener('click', event => {
        const btn = event.target.closest('[data-h2h-clear]');
        if (!btn) return;
        const key = btn.dataset.h2hClear;
        if (key === 'category') { state.category = 'all'; state.tournament = ''; }
        else if (key === 'stage') state.stage = 'all';
        else if (key === 'competition') state.competition = 'all';
        else if (key === 'strict') state.strict = false;
        else if (key === 'color') state.color = 'all';
        else if (key === 'dates') { state.from = ''; state.to = ''; }
        else if (key === 'unknown' || key === 'includeUnofficial') state[key] = true;
        else if (key === 'result') state.result = 'all';
        state.page = 1;
        writeUrl(true);
        load();
      });
    }
    const reload = (key, value, resetPage) => {
      state[key] = value;
      if (resetPage !== false) state.page = 1;
      writeUrl(true);
      load();
    };
    dom.category.addEventListener('change', event => {
      // 换赛事类别后原赛事可能不在范围内，交给服务返回的 facets 校正。
      state.tournament = '';
      reload('category', event.target.value);
    });
    dom.tournament.addEventListener('change', event => reload('tournament', event.target.value));
    dom.stage.addEventListener('change', event => reload('stage', event.target.value));
    dom.competition.addEventListener('change', event => reload('competition', event.target.value));
    dom.color.addEventListener('change', event => reload('color', event.target.value));
    dom.result.addEventListener('change', event => reload('result', event.target.value));
    dom.includeUnofficial.addEventListener('change', event => reload('includeUnofficial', event.target.checked));
    dom.unknown.addEventListener('change', event => reload('unknown', event.target.checked));
    if (dom.sgf) dom.sgf.addEventListener('change', event => reload('sgf', event.target.checked));
    if (dom.strict) dom.strict.addEventListener('change', event => reload('strict', event.target.checked));
    const dateChanged = () => {
      invalidateResults();
      state.from = dom.from.value.trim();
      state.to = dom.to.value.trim();
      state.page = 1;
      dateTimer = setTimeout(() => {
        writeUrl(true);
        load();
      }, 260);
    };
    dom.from.addEventListener('input', dateChanged);
    dom.to.addEventListener('input', dateChanged);
    const presetBar = document.getElementById('h2hQuickPresets');
    if (presetBar) {
      presetBar.addEventListener('click', event => {
        const btn = event.target.closest('[data-h2h-preset]');
        if (!btn || btn.disabled) return;
        const key = btn.dataset.h2hPreset;
        const recent3yFrom = String(new Date().getFullYear() - 2);
        if (key === 'all') {
          Object.assign(state, {
            category: 'all', tournament: '', stage: 'all', competition: 'all', strict: false, includeUnofficial: true, color: 'all',
            from: '', to: '', unknown: true, result: 'all', sgf: false, page: 1, exclude: '', excludePrelim: '',
          });
        } else if (key === 'world') {
          state.tournament = '';
          state.category = state.category === 'world' ? 'all' : 'world';
          state.page = 1;
        } else if (key === 'recent3y') {
          if (state.from === recent3yFrom && !state.to) {
            state.from = '';
          } else {
            state.from = recent3yFrom;
            state.to = '';
          }
          state.page = 1;
        } else if (key === 'sgf') {
          state.sgf = !state.sgf;
          state.page = 1;
        }
        writeUrl(true);
        load();
      });
    }
    dom.reset.addEventListener('click', () => {
      Object.assign(state, {
        category: 'all', tournament: '', stage: 'all', competition: 'all', strict: false, includeUnofficial: true, color: 'all',
        from: '', to: '', unknown: true, result: 'all', sgf: false, page: 1, exclude: '', excludePrelim: '',
      });
      writeUrl(true);
      load();
    });
    window.addEventListener('popstate', () => {
      readUrl();
      load();
    });
    document.addEventListener('click', event => {
      if (!event.target.closest('.h2h-player')) {
        for (const side of ['a', 'b']) {
          if (picking[side]) togglePicker(side, false);
        }
      }
    });
  }

  function init() {
    dom.status = $('h2hStatus');
    dom.playerA = $('h2hPlayerA');
    dom.playerB = $('h2hPlayerB');
    dom.body = $('h2hBody');
    dom.score = $('h2hScore');
    dom.summaryDetails = $('h2hSummaryDetails');
    dom.colors = $('h2hColors');
    dom.listBody = $('h2hListBody');
    dom.pager = $('h2hPager');
    dom.notes = $('h2hNotes');
    dom.tabs = $('h2hTabs');
    dom.swap = $('h2hSwap');
    dom.filterToggle = $('h2hFilterToggle');
    dom.filterBody = $('h2hFilterBody');
    dom.activePills = $('h2hActivePills');
    dom.filterNote = $('h2hFilterNote');
    dom.reset = $('h2hReset');
    dom.category = $('h2hCategory');
    dom.tournament = $('h2hTournament');
    dom.stage = $('h2hStage');
    dom.competition = $('h2hCompetition');
    dom.strict = $('h2hStrict');
    dom.color = $('h2hColor');
    dom.from = $('h2hFrom');
    dom.to = $('h2hTo');
    dom.includeUnofficial = $('h2hIncludeUnofficial');
    dom.unknown = $('h2hUnknown');
    dom.result = $('h2hResult');
    dom.sgf = $('h2hSgf');
    dom.listHint = $('h2hListHint');
    if (!window.GoViewerModel || !window.GoViewerFlags) {
      setStatus('页面脚本未能加载，请刷新页面重试。', 'error');
      return;
    }
    readUrl();
    bindControls();
    exportControl = window.GoH2hExport?.bind({
      getPayload: () => lastPayload,
      getState: () => state,
      buildFilterTags: buildExportFilterTags,
      renderListHtml: (items, payload) => state.view === 'series'
        ? renderSeriesMarkup(items, payload)
        : renderGamesMarkup(items, payload),
      fetchAllItems: fetchExportItems,
    }) || null;
    renderPlayers(null);
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // 供浏览器检查读取当前状态，不参与页面渲染。
  window.GoViewerHeadToHead = {
    state,
    reload: load,
    api,
  };
})();
