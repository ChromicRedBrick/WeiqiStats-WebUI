/* 多棋手横向对比独立页（方案一：年度群像横向对比 + 方案二：N×N 群体内战与去重口径）。 */
(function () {
  'use strict';

  const client = window.GoStatsDataClient;
  const E = window.GoViewerModel.escape;
  const flagHtml = nat => (nat && window.GoViewerFlags?.html ? window.GoViewerFlags.html(nat) : '');
  const TIERS = {world: '世界大赛', women_world: '女子世界大赛', league: '本土联赛',
    mixed: '混合／男子赛', other: '其他赛事'};
  const HEAT_TIER_UPPER = {t1: 30, t2: 50, t3: 60, t4: 75, t5: 90};
  const MIN_PEAK_DECIDED = 3;
  const GROUP_LABELS = {nationality: '按国籍', generation: '按世代', custom: '自定义'};
  const PRESETS = {
    women: [
      ['唐嘉雯'], ['於之莹', '於之瑩', '于之莹'], ['崔精'], ['金恩持'],
      ['上野爱咲美', '上野愛咲美'], ['藤泽里菜', '藤澤里菜'],
    ],
    china: [['柯洁'], ['李轩豪'], ['丁浩']],
    korea: [['申真谞'], ['朴廷桓'], ['卞相壹']],
    'china-korea': [['柯洁'], ['申真谞'], ['丁浩'], ['李轩豪'], ['朴廷桓']],
  };

  const state = {
    players: [],       // [{id, name_zh, nationality}]
    year: '',          // '' or '2026'
    from: '',
    to: '',
    strict: true,
    scope: 'all',      // 'all' | 'internal' | 'external'
    sortKey: 'win_rate',
    sortDir: -1,       // -1 desc, 1 asc
    exclusions: [],
    excludePrelim: false,
    ratingSystem: 'goratings',
    groupMode: 'nationality',
    assignments: new Map(),
  };
  let lastPayload = null;
  let reqToken = 0;
  let compareController = null;
  let presetController = null;

  const $ = id => document.getElementById(id);

  function readUrl() {
    const p = new URLSearchParams(location.search);
    const rawPlayers = [...new Set((p.get('players') || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 12);
    state.players = rawPlayers.map(id => ({id, name_zh: id, nationality: ''}));
    state.year = p.get('year') || '';
    state.from = p.get('from') || '';
    state.to = p.get('to') || '';
    state.strict = p.get('strict') !== '0';
    const sc = p.get('scope') || 'all';
    state.scope = ['all', 'internal', 'external'].includes(sc) ? sc : 'all';
    state.exclusions = (p.get('exclude') || '').split(',').filter(Boolean);
    state.excludePrelim = p.get('exclude_prelim') === '1';
    const ratingSystem = p.get('rating_system');
    state.ratingSystem = ['china', 'korea'].includes(ratingSystem) ? ratingSystem : 'goratings';
    const group = p.get('group');
    state.groupMode = ['generation', 'custom'].includes(group) ? group : 'nationality';
    try {
      const assignments = JSON.parse(p.get('groups') || '{}');
      for (const [id, name] of Object.entries(assignments)) {
        if (rawPlayers.includes(id) && typeof name === 'string' && name.trim()) {
          state.assignments.set(id, name.trim().slice(0, 20));
        }
      }
    } catch (_) {}
  }

  function syncUrl() {
    const url = new URL(location.href);
    if (state.players.length) url.searchParams.set('players', state.players.map(p => p.id).join(','));
    else url.searchParams.delete('players');
    if (state.year) url.searchParams.set('year', state.year);
    else url.searchParams.delete('year');
    for (const key of ['from', 'to']) {
      if (state[key]) url.searchParams.set(key, state[key]);
      else url.searchParams.delete(key);
    }
    if (!state.strict) url.searchParams.set('strict', '0');
    else url.searchParams.delete('strict');
    if (state.scope !== 'all') url.searchParams.set('scope', state.scope);
    else url.searchParams.delete('scope');
    const assignments = Object.fromEntries(state.players
      .filter(player => state.assignments.has(player.id)).map(player => [player.id, state.assignments.get(player.id)]));
    const options = {exclude: state.exclusions.join(','), exclude_prelim: state.excludePrelim ? '1' : '',
      rating_system: state.ratingSystem === 'goratings' ? '' : state.ratingSystem,
      group: state.groupMode === 'nationality' ? '' : state.groupMode,
      groups: Object.keys(assignments).length ? JSON.stringify(assignments) : ''};
    for (const [key, value] of Object.entries(options)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    try { history.replaceState(null, '', url); } catch (_) {}
  }

  function setStatus(msg, isError = false) {
    const el = $('compareStatus');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-error', isError);
    el.hidden = !msg;
  }

  function showOlderService({blocked = false, clearDates = false} = {}) {
    $('compareLegacyActions').hidden = !blocked;
    $('compareLegacyReset').dataset.clearDates = String(clearDates);
    const update = client.isPublic ? '公开服务更新后可使用完整对比。' : '重启查看器后可使用完整对比。';
    setStatus((blocked ? '当前服务无法应用所选筛选。' : '当前服务支持基础对比。') + update, blocked);
  }

  function setPresetStatus(message) {
    const status = $('comparePresetStatus');
    status.textContent = message;
    status.hidden = !message;
  }

  function setPlayers(players) {
    presetController?.abort();
    $('comparePreset').value = '';
    setPresetStatus('');
    state.players = players;
    refreshSelection();
  }

  function refreshSelection() {
    renderChips();
    syncUrl();
    runCompare();
  }

  function renderChips() {
    const wrap = $('compareSelectedChips');
    if (!wrap) return;
    if (!state.players.length) {
      wrap.innerHTML = '<span class="compare-section-hint">尚未选择棋手，请在上方搜索添加 2–12 位棋手。</span>';
      return;
    }
    wrap.innerHTML = state.players.map(p => `
      <span class="compare-chip">
        ${flagHtml(p.nationality)}
        <span>${E(p.name_zh || p.id)}</span>
        <button type="button" class="compare-chip-rm" data-rm="${E(p.id)}" aria-label="移除 ${E(p.name_zh || p.id)}">×</button>
      </span>
    `).join('');
    wrap.querySelectorAll('.compare-chip-rm').forEach(btn => {
      btn.onclick = () => {
        setPlayers(state.players.filter(p => p.id !== btn.dataset.rm));
      };
    });
  }

  function fmtPct(rate) {
    return rate == null ? '—' : `${(rate * 100).toFixed(1)}%`;
  }

  function recordText(bucket, showShare = false) {
    if (!bucket?.total) return '—';
    const extra = bucket.total - bucket.decided;
    return `${bucket.wins}胜${bucket.losses}负${extra ? `，另${extra}局` : ''} · ${fmtPct(bucket.win_rate)}${showShare ? ` · 占 ${fmtPct(bucket.share)}` : ''}`;
  }

  function renderOverviewTable(players, advanced) {
    const tbody = $('compareOverviewBody');
    if (!tbody) return;
    const valOf = (p, key) => {
      if (key === 'world_rate') return p.by_category?.world_all?.win_rate ?? -1;
      if (key === 'avg_rating') return p.opponent_strength?.avg_rating ?? -1;
      const v = p.overall?.[key];
      return v == null ? -1 : v;
    };
    const sorted = players.slice().sort((a, b) => {
      const d = valOf(a, state.sortKey) - valOf(b, state.sortKey);
      return d !== 0 ? d * state.sortDir : (b.overall.decided - a.overall.decided);
    });
    tbody.innerHTML = sorted.map(p => {
      const ov = p.overall;
      const pct = ov.win_rate != null ? Math.round(ov.win_rate * 100) : 0;
      const wr = p.by_category?.world_all;
      const strength = p.opponent_strength;
      const wrText = wr && wr.decided ? `${wr.wins}-${wr.losses} (${fmtPct(wr.win_rate)})` : '—';
      return `<tr>
        <td><a class="compare-leader-player" href="player.html?id=${encodeURIComponent(p.id)}">${flagHtml(p.nationality)}<span>${E(p.name_zh)}</span></a></td>
        <td class="col-num">${ov.total}</td>
        <td class="col-num">${ov.wins}</td>
        <td class="col-num">${ov.losses}</td>
        <td class="col-num"><span class="compare-rate-bar"><span class="compare-rate-track"><span class="compare-rate-fill" style="width:${pct}%"></span></span><strong>${fmtPct(ov.win_rate)}</strong></span></td>
        <td class="col-num">${ov.max_win_streak || '—'}</td>
        <td class="col-num">${ov.max_loss_streak || '—'}</td>
        ${advanced ? `<td class="col-num">${strength.avg_rating == null ? '—' : `${strength.avg_rating.toFixed(1)} <small>${strength.matched_games}/${strength.total_games} 局</small>`}</td>
        <td class="col-num">${recordText(strength.vs_top20)}</td>
        <td class="col-num">${recordText(strength.vs_top50)}</td>` : ''}
        <td class="col-num">${E(wrText)}</td>
      </tr>`;
    }).join('');
  }

  function linkTo(page, params, hash = '') {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value != null && value !== '') query.set(key, value);
    }
    return E(`${page}?${query}${hash}`);
  }

  function renderDumbbells(players) {
    const wrap = $('compareDumbbellList');
    if (!wrap) return;
    const ordered = players.slice().sort((a, b) => {
      const da = a.by_color?.white_minus_black_pp;
      const db = b.by_color?.white_minus_black_pp;
      return Math.abs(db ?? -1) - Math.abs(da ?? -1);
    });
    const rates = [];
    for (const p of ordered) {
      if (p.by_color?.black?.win_rate != null) rates.push(p.by_color.black.win_rate * 100);
      if (p.by_color?.white?.win_rate != null) rates.push(p.by_color.white.win_rate * 100);
    }
    let axisMin = 0;
    let axisMax = 100;
    if (rates.length) {
      axisMin = Math.max(0, Math.floor((Math.min(...rates) - 6) / 10) * 10);
      axisMax = Math.min(100, Math.ceil((Math.max(...rates) + 6) / 10) * 10);
      if (axisMax - axisMin < 20) {
        axisMin = Math.max(0, axisMin - 10);
        axisMax = Math.min(100, axisMax + 10);
      }
    }
    const span = Math.max(1, axisMax - axisMin);
    const toPos = pct => ((pct - axisMin) / span) * 100;
    const step = span <= 40 ? 10 : 20;
    const ticks = [];
    for (let v = axisMin; v <= axisMax; v += step) ticks.push(v);
    if (ticks[ticks.length - 1] !== axisMax) ticks.push(axisMax);
    const hasMid50 = axisMin < 50 && axisMax > 50;
    const mid50Pos = hasMid50 ? toPos(50) : null;
    const axisHtml = `<div class="dumbbell-axis-row" aria-hidden="true">
      <span></span>
      <div class="dumbbell-axis">${ticks.map(v =>
        `<span class="dumbbell-tick${v === 50 ? ' is-mid' : ''}" style="left:${toPos(v).toFixed(1)}%">${v}%</span>`
      ).join('')}</div>
      <span class="dumbbell-axis-label">黑 / 白 / 差值</span>
    </div>`;
    const rowsHtml = ordered.map(p => {
      const b = p.by_color?.black || {};
      const w = p.by_color?.white || {};
      const bPct = b.win_rate != null ? (b.win_rate * 100) : null;
      const wPct = w.win_rate != null ? (w.win_rate * 100) : null;
      const bPos = bPct != null ? toPos(bPct) : null;
      const wPos = wPct != null ? toPos(wPct) : null;
      const diff = p.by_color?.white_minus_black_pp;
      const spanHtml = (bPos != null && wPos != null)
        ? `<span class="dumbbell-span" style="left:${Math.min(bPos, wPos).toFixed(1)}%;width:${Math.abs(wPos - bPos).toFixed(1)}%"></span>` : '';
      const midLineHtml = mid50Pos != null
        ? `<span class="dumbbell-midline" style="left:${mid50Pos.toFixed(1)}%"></span>` : '';
      const diffStr = diff == null ? '—' : `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}pp`;
      const diffCls = diff != null && Math.abs(diff) >= 5 ? ' is-wide' : '';
      return `<div class="dumbbell-row">
        <span class="dumbbell-name">${flagHtml(p.nationality)}${E(p.name_zh)}</span>
        <div class="dumbbell-track" title="执黑 ${fmtPct(b.win_rate)} / 执白 ${fmtPct(w.win_rate)}">
          ${midLineHtml}
          ${spanHtml}
          ${bPos != null ? `<span class="dumbbell-dot dumbbell-dot--black" style="left:${bPos.toFixed(1)}%"></span>` : ''}
          ${wPos != null ? `<span class="dumbbell-dot dumbbell-dot--white" style="left:${wPos.toFixed(1)}%"></span>` : ''}
        </div>
        <span class="dumbbell-meta"><span class="dumbbell-meta-pair">黑 ${fmtPct(b.win_rate)} · 白 ${fmtPct(w.win_rate)}</span><strong class="dumbbell-diff${diffCls}">白-黑 ${E(diffStr)}</strong></span>
      </div>`;
    }).join('');
    wrap.innerHTML = axisHtml + rowsHtml;
  }

  function dateBounds(query) {
    return {from: query.year || query.from, to: query.year || query.to};
  }

  function renderSandbox(data) {
    const wrap = $('compareExcludeChips');
    const summary = $('compareExcludeSummary');
    const details = $('compareExcludeControls');
    const totalCount = data.tournaments.length;
    const excludedCount = data.tournaments.filter(event => event.excluded).length;
    const outsideCount = state.exclusions.length - excludedCount;
    if (summary) {
      const count = excludedCount ? `已排除 ${excludedCount} / ${totalCount} 项` : `共 ${totalCount} 项`;
      const outside = outsideCount > 0 ? `，另有 ${outsideCount} 项排除在当前范围外` : '';
      summary.textContent = `按赛事临时排除（${count}${outside}）`;
    }
    if (details && excludedCount > 0) details.open = true;
    const needle = $('compareEventSearch').value.trim().toLowerCase();
    const matching = data.tournaments.filter(event =>
      `${event.name} ${event.id}`.toLowerCase().includes(needle));
    wrap.innerHTML = matching.map(event =>
      `<label><input type="checkbox" data-exclude-id="${E(event.id)}"${event.excluded ? ' checked' : ''}> ${E(event.name)} <small>${event.unique_matches}局</small></label>`
    ).join('') || '<span class="compare-section-hint">没有符合条件的赛事。</span>';
  }

  function renderTiers(data) {
    const tierEntries = Object.entries(TIERS);
    const activeTiers = tierEntries.filter(([tier]) =>
      data.players.some(player => (player.by_tier?.[tier]?.total || 0) > 0));
    const visibleTiers = activeTiers.length ? activeTiers : tierEntries;
    const hasExclusion = state.exclusions.length > 0 || state.excludePrelim;
    const head = '<th>棋手</th>' + visibleTiers.map(([, label]) => `<th>${label}</th>`).join('')
      + (hasExclusion ? '<th>胜率变化</th><th>名次变化</th>' : '');
    const signed = (value, decimals) => `${value > 0 ? '+' : ''}${value.toFixed(decimals)}`;
    const rows = data.players.map(player => {
      const o = player.overall;
      const rate = o.win_rate_delta_pp == null ? '' : ` (${signed(o.win_rate_delta_pp, 1)}pp)`;
      const rank = o.rank_delta ? ` (${o.rank_delta > 0 ? '升' : '降'}${Math.abs(o.rank_delta)}位)` : '';
      const deltaCols = hasExclusion
        ? `<td>${fmtPct(o.baseline_win_rate)} → ${fmtPct(o.win_rate)}${rate}</td>
           <td>${o.baseline_rank ?? '—'} → ${o.rank ?? '—'}${rank}</td>`
        : '';
      return `<tr><td>${E(player.name_zh)}</td>${visibleTiers.map(([tier]) =>
        `<td>${recordText(player.by_tier[tier], true)}</td>`).join('')}${deltaCols}</tr>`;
    }).join('');
    $('compareTierWrap').innerHTML = `<table class="matches-table compare-table data-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  function heatRateText(month) {
    if (month.win_rate == null) return '';
    const pct = month.win_rate * 100;
    const rounded = pct.toFixed(1);
    const upper = HEAT_TIER_UPPER[month.tier];
    return `${upper != null && Number(rounded) >= upper ? pct.toFixed(2) : rounded}%`;
  }

  function renderHeatmap(players, query) {
    const wrap = $('compareHeatmapWrap');
    if (!wrap) return;
    const months = Array.from({length: 12}, (_, i) => i + 1);
    const head = `<tr><th>棋手</th>${months.map(m => `<th>${m}月</th>`).join('')}</tr>`;
    const {from, to} = dateBounds(query);
    $('compareHeatmapHint').hidden = Boolean(query.year || (from && to && String(from).slice(0, 4) === String(to).slice(0, 4)));
    const body = players.map(p => {
      const eligible = p.by_month.filter(m => m.decided >= MIN_PEAK_DECIDED && m.win_rate != null);
      const peakRate = eligible.length ? Math.max(...eligible.map(m => m.win_rate)) : null;
      return `<tr>
      <td>${flagHtml(p.nationality)} ${E(p.name_zh)}</td>
      ${p.by_month.map(m => {
        if (!m.total) return '<td><span class="compare-section-hint">—</span></td>';
        const href = linkTo('player.html', {
          id: p.id, games_month: m.month, games_from: from, games_to: to,
          games_strict: query.strict ? '1' : '', games_compare: query.players.join(','),
          games_scope: query.scope,
          games_exclude: query.exclude_tournaments.join(','),
          games_exclude_prelim: query.exclude_prelim ? '1' : '',
        }, '#games');
        const isPeak = m.decided >= MIN_PEAK_DECIDED && peakRate != null && m.win_rate === peakRate;
        const pctText = heatRateText(m);
        return `<td><a class="heat-cell-link heat-${E(m.tier)}${isPeak ? ' is-peak' : ''}" href="${href}" title="${E(p.name_zh)} ${m.month}月：${m.wins}胜${m.losses}负${pctText ? `（${pctText}）` : ''}，共${m.total}局${isPeak ? ' · 个人最佳月份' : ''}"><span class="heat-cell-wl">${m.wins}-${m.losses}</span>${pctText ? `<span class="heat-cell-pct">${pctText}</span>` : ''}</a></td>`;
      }).join('')}
    </tr>`;
    }).join('');
    wrap.innerHTML = `<table class="matches-table compare-heat-table data-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  function renderRegions(players) {
    const wrap = $('compareRegionWrap');
    const codes = {CHN: '中国', KOR: '韩国', JPN: '日本', TPE: '中国台北'};
    if (wrap) {
      const hasMainArena = players.some(p => p.main_arena && codes[p.main_arena.code]);
      const head = `<tr><th>棋手</th>${Object.values(codes).map(label => `<th class="col-num">对${label}</th>`).join('')}${hasMainArena ? '<th>主战场</th>' : ''}</tr>`;
      const body = players.map(p => {
        const arena = p.main_arena;
        const region = arena && codes[arena.code];
        return `<tr>
        <td>${flagHtml(p.nationality)} ${E(p.name_zh)}</td>
        ${Object.keys(codes).map(code => {
          const b = p.by_country?.[code];
          return `<td class="col-num">${b && b.decided ? `${b.wins}-${b.losses} (${fmtPct(b.win_rate)})` : '—'}</td>`;
        }).join('')}
        ${hasMainArena ? `<td>${region ? `<span class="arena-warn-badge">${region}国内赛事 ${arena.games}/${arena.total} 局</span>` : '—'}</td>` : ''}
      </tr>`;
      }).join('');
      wrap.innerHTML = `<table class="matches-table compare-table data-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    }
  }

  function renderMatrix(players, matrix, query) {
    const wrap = $('compareMatrixWrap');
    if (!wrap) return;
    if (query.scope === 'external') {
      wrap.innerHTML = '<p class="compare-section-hint">群外对局口径不含群内交锋。</p>';
      return;
    }
    const {from, to} = dateBounds(query);
    const head = `<tr><th>行 ＼ 列</th>${players.map(p => `<th>${E(p.name_zh)}</th>`).join('')}</tr>`;
    const body = players.map(pa => `<tr>
      <td>${flagHtml(pa.nationality)} ${E(pa.name_zh)}</td>
      ${players.map(pb => {
        if (pa.id === pb.id) return '<td class="nxn-diag">—</td>';
        const cell = matrix?.[pa.id]?.[pb.id];
        if (!cell || !cell.total) return '<td><span class="compare-section-hint">0-0</span></td>';
        const cls = cell.wins > cell.losses ? 'nxn-pos' : cell.wins < cell.losses ? 'nxn-neg' : 'nxn-even';
        const href = linkTo('head-to-head.html', {
          a: pa.id, b: pb.id, from, to, strict: query.strict ? '1' : '',
          include_unknown_date: from || to ? '0' : '',
          exclude: query.exclude_tournaments.join(','),
          exclude_prelim: query.exclude_prelim ? '1' : '',
        });
        return `<td class="${cls}"><a class="nxn-cell-link" href="${href}" target="_blank" rel="noopener noreferrer" title="${E(pa.name_zh)} 对 ${E(pb.name_zh)}：${cell.wins}胜${cell.losses}负（${fmtPct(cell.win_rate)}）">${cell.wins}-${cell.losses}</a></td>`;
      }).join('')}
    </tr>`).join('');
    wrap.innerHTML = `<table class="matches-table compare-nxn-table data-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  function groupName(player) {
    if (state.groupMode === 'custom') return state.assignments.get(player.id) || '未分组';
    if (state.groupMode === 'generation') {
      const year = player.birth_year;
      return year == null ? '出生年份未知' : year >= 2005 ? '2005年及以后'
        : year >= 2000 ? '00–04年' : year >= 1995 ? '95–99年' : '1995年前';
    }
    return player.nationality ? window.GoViewerFlags.info(player.nationality).name : '国籍未知';
  }

  function groupReport(data) {
    const byName = new Map();
    const fields = ['total', 'decided', 'wins', 'losses', 'no_result', 'other_results'];
    for (const player of data.players) {
      const name = groupName(player);
      if (!byName.has(name)) byName.set(name, {name, members: [], ...Object.fromEntries(fields.map(key => [key, 0]))});
      const group = byName.get(name);
      group.members.push(player);
      for (const key of fields) group[key] += player.overall[key];
    }
    const groups = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans'));
    for (const group of groups) {
      group.win_rate = group.decided ? group.wins / group.decided : null;
      group.avg_games = group.total / group.members.length;
    }
    const duels = [];
    if (data.query.scope !== 'external') {
      for (const [index, left] of groups.entries()) {
        for (const right of groups.slice(index + 1)) {
          const duel = {from: left.name, to: right.name, ...Object.fromEntries(fields.map(key => [key, 0]))};
          for (const a of left.members) {
            for (const b of right.members) {
              const cell = data.matrix[a.id][b.id];
              for (const key of fields) duel[key] += cell[key];
            }
          }
          duel.win_rate = duel.decided ? duel.wins / duel.decided : null;
          duels.push(duel);
        }
      }
    }
    return {mode: GROUP_LABELS[state.groupMode], groups, duels};
  }

  function renderGroups(data, updateEditors = false) {
    const report = groupReport(data);
    const custom = $('compareCustomGroups');
    custom.hidden = state.groupMode !== 'custom';
    if (updateEditors && !custom.hidden) {
      custom.innerHTML = data.players.map(player =>
        `<label>${E(player.name_zh)} <input type="text" maxlength="20" data-group-player="${E(player.id)}"
          placeholder="组名" value="${E(state.assignments.get(player.id) || '')}"></label>`
      ).join('');
    }
    $('compareGroupBasis').textContent = `${report.mode}。组内战绩汇总棋手人次，阵营交锋只计所选棋手间的独立棋局。`;
    $('compareNatGroups').innerHTML = report.groups.map(group => `<div class="nat-group-pill">
      <strong>${E(group.name)}</strong> · ${group.members.length} 人 · 加权胜率 ${fmtPct(group.win_rate)}
      · 人均 ${group.avg_games.toFixed(1)} 局 · ${E(group.members.map(player => player.name_zh).join('、'))}</div>`).join('');
    $('compareGroupDuels').innerHTML = report.duels.length
      ? `<table class="matches-table compare-table data-table"><thead><tr><th>阵营</th><th>对手阵营</th><th>直接交锋</th><th>独立棋局</th></tr></thead><tbody>
        ${report.duels.map(duel => `<tr><td>${E(duel.from)}</td><td>${E(duel.to)}</td><td>${recordText(duel)}</td><td>${duel.total}</td></tr>`).join('')}</tbody></table>`
      : `<p class="compare-section-hint">${data.query.scope === 'external' ? '当前口径不含群内交锋。' : '至少两个阵营可查看直接交锋。'}</p>`;
    $('compareFootnote').textContent = data.footnote + `阵营分组 ${report.mode}。`;
    return report;
  }

  function renderPayload(data) {
    const byId = new Map(data.players.map(p => [p.id, p]));
    state.players = data.query.players.map(id => byId.get(id));
    state.year = data.query.year ? String(data.query.year) : '';
    state.from = data.query.from;
    state.to = data.query.to;
    state.exclusions = data.query.exclude_tournaments;
    renderChips();
    syncUrl();

    const yearSel = $('compareYearSelect');
    const years = [...new Set([...(data.available_years || []), data.query.year].filter(Boolean))].sort((a, b) => b - a);
    yearSel.replaceChildren(new Option('全部年份', ''), ...years.map(y => new Option(`${y} 年`, y)));
    yearSel.value = state.year;

    const t = data.cohort_totals || {};
    const scopeLabels = {all: '全部对局', internal: '仅群内互战', external: '仅群外对局'};
    const period = data.query.year ? `${data.query.year} 年`
      : data.query.from && data.query.to ? `${data.query.from} 至 ${data.query.to}`
      : data.query.from ? `自 ${data.query.from}`
      : data.query.to ? `截至 ${data.query.to}` : '全部年份';
    $('compareSummaryStrip').innerHTML = `
      <span>对比 <strong>${t.player_count || 0}</strong> 人</span>
      <span>${E(period)} · <strong>${scopeLabels[data.query.scope]}</strong>${data.query.strict ? ' · 严格口径' : ''}</span>
      <span>已完成对局 <strong>${t.appearances_total || 0}</strong> 人次，去重后 <strong>${t.unique_matches_total || 0}</strong> 局，群内互战 <strong>${t.internal_unique_matches || 0}</strong> 局</span>
      <span>合计胜率 <strong>${fmtPct(t.win_rate)}</strong></span>
      ${t.unknown_color_excluded ? `<span>执色未知 <strong>${t.unknown_color_excluded}</strong> 人次，未计入黑白对比</span>` : ''}
    `;

    $('compareLeadersGrid').innerHTML = (data.leaderboards || []).map(item => `
      <div class="compare-leader-card">
        <span class="compare-leader-label">${E(item.label)}</span>
        <a class="compare-leader-player" href="player.html?id=${encodeURIComponent(item.player_id)}">${flagHtml(item.nationality)}<span>${E(item.player_name)}</span></a>
        <span class="compare-leader-val">${E(item.display)}</span>
      </div>
    `).join('') || '<span class="compare-section-hint">当前筛选区间暂无有效样本。</span>';

    document.querySelectorAll('[data-compare-advanced]').forEach(element => { element.hidden = !data.advanced; });
    renderOverviewTable(data.players, data.advanced);
    if (data.advanced) {
      $('compareRatingNote').textContent = data.rating_reference.label;
      $('btnCompareResetExclude').hidden = !state.exclusions.length && !state.excludePrelim;
      renderSandbox(data);
      renderTiers(data);
      renderGroups(data, true);
    }
    renderDumbbells(data.players || []);
    renderHeatmap(data.players, data.query);
    renderRegions(data.players || []);
    renderMatrix(data.players, data.matrix, data.query);

    $('compareBody').hidden = false;
    $('compareExportActions').hidden = !data.advanced;
    lastPayload = data;
    if (data.advanced) setStatus('');
    else showOlderService();
  }

  async function runCompare() {
    const tok = ++reqToken;
    compareController?.abort();
    lastPayload = null;
    $('compareLegacyActions').hidden = true;
    $('compareExportActions').hidden = true;
    if ($('compareExportDialog').open) $('compareExportDialog').close();
    if ($('compareMarkdownDialog').open) $('compareMarkdownDialog').close();
    $('compareBody').hidden = true;
    if (state.players.length < 2) {
      setStatus('请添加至少 2 位棋手开始对比。');
      return;
    }
    compareController = new AbortController();
    setStatus('正在读取对比数据…');
    const params = {
      players: state.players.map(p => p.id).join(','),
      year: state.year,
      from: state.from,
      to: state.to,
      strict: state.strict ? '1' : '0',
      scope: state.scope,
      exclude_tournaments: state.exclusions.join(','),
      exclude_prelim: state.excludePrelim ? '1' : '',
      rating_system: state.ratingSystem === 'goratings' ? '' : state.ratingSystem,
    };
    const advancedFilters = params.exclude_tournaments || params.exclude_prelim || params.rating_system;
    const datesRequested = Boolean(params.from || params.to);
    try {
      const payload = await client.playerCompare(params, {controller: compareController});
      if (tok !== reqToken) return;
      const query = payload?.query;
      if (!Array.isArray(query?.players) || !Array.isArray(payload.players)) {
        setStatus('对比数据格式有误，请刷新后重试。', true);
        return;
      }
      const advanced = Array.isArray(query.exclude_tournaments) && Array.isArray(payload.tournaments)
        && typeof payload.rating_reference?.label === 'string' && typeof payload.footnote === 'string'
        && payload.players.every(player => player.opponent_strength && player.by_tier);
      const unsupportedDates = datesRequested && (query.from !== params.from.trim() || query.to !== params.to.trim());
      if (unsupportedDates || (advancedFilters && !advanced)) {
        showOlderService({blocked: true, clearDates: unsupportedDates});
        return;
      }
      renderPayload({...payload, advanced, query: {...query,
        from: query.from ?? '', to: query.to ?? '',
        exclude_tournaments: advanced ? query.exclude_tournaments : [],
      }});
    } catch (err) {
      if (tok !== reqToken || err?.name === 'AbortError') return;
      if (err?.code === 'unknown_parameter' && (advancedFilters || datesRequested)) {
        showOlderService({blocked: true, clearDates: datesRequested});
        return;
      }
      setStatus(err?.message || '对比数据加载失败。', true);
    }
  }

  async function applyPreset(key) {
    presetController?.abort();
    const names = PRESETS[key];
    if (!names) {
      setPresetStatus('');
      return;
    }
    const controller = new AbortController();
    presetController = controller;
    setPresetStatus('正在读取快捷组合…');
    try {
      const resolved = await Promise.all(names.map(async variants => {
        for (const name of variants) {
          const result = await client.searchComparePlayers(name, 10, {controller});
          const matches = result.items.filter(player =>
            [player.name_zh, player.name_native, ...(player.aliases || [])].includes(name));
          if (matches.length === 1) return matches[0];
        }
        return null;
      }));
      if (controller.signal.aborted) return;
      const players = [...new Map(resolved.filter(Boolean).map(p => [p.id, p])).values()];
      const missing = names.filter((_, i) => !resolved[i]).map(variants => variants[0]);
      if (players.length < 2) {
        setPresetStatus('当前档案中的组合棋手不足两位。');
        return;
      }
      setPresetStatus(missing.length ? `未匹配：${missing.join('、')}` : '');
      state.players = players;
      refreshSelection();
    } catch (err) {
      if (!controller.signal.aborted) setPresetStatus('快捷组合加载失败。');
    }
  }

  function bindEvents() {
    const searchInput = $('comparePlayerSearch');
    const resultsBox = $('compareSearchResults');
    let searchTimer = 0;
    let searchController = null;

    const hideResults = () => {
      clearTimeout(searchTimer);
      searchController?.abort();
      resultsBox.hidden = true;
      resultsBox.innerHTML = '';
    };
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim();
      hideResults();
      if (!q) return;
      searchTimer = setTimeout(async () => {
        const controller = new AbortController();
        searchController = controller;
        try {
          const res = await client.searchComparePlayers(q, 10, {controller});
          if (controller.signal.aborted) return;
          const items = res.items;
          if (!items.length) {
            resultsBox.innerHTML = '<div class="compare-section-hint" style="padding:0.45rem 0.6rem;">未找到匹配棋手</div>';
            resultsBox.hidden = false;
            return;
          }
          resultsBox.innerHTML = items.map(p => `
            <button type="button" class="compare-search-item" data-id="${E(p.id)}" data-name="${E(p.name_zh || p.id)}" data-nat="${E(p.nationality || '')}">
              ${flagHtml(p.nationality)}<span>${E(p.name_zh || p.id)}</span>
            </button>
          `).join('');
          resultsBox.hidden = false;
          resultsBox.querySelectorAll('.compare-search-item').forEach(btn => {
            btn.onclick = () => {
              const id = btn.dataset.id;
              if (!state.players.some(p => p.id === id) && state.players.length < 12) {
                setPlayers([...state.players, {id, name_zh: btn.dataset.name, nationality: btn.dataset.nat}]);
              }
              searchInput.value = '';
              hideResults();
            };
          });
        } catch (err) {
          if (controller.signal.aborted) return;
          resultsBox.textContent = err?.message || '棋手搜索失败。';
          resultsBox.hidden = false;
        }
      }, 180);
    });

    document.addEventListener('pointerdown', ev => {
      if (!resultsBox.hidden && !searchInput.parentElement?.contains(ev.target)) hideResults();
    });

    $('compareYearSelect').addEventListener('change', ev => {
      state.year = ev.target.value;
      state.from = state.to = $('compareFrom').value = $('compareTo').value = '';
      syncUrl();
      runCompare();
    });
    for (const [key, id] of [['from', 'compareFrom'], ['to', 'compareTo']]) {
      $(id).addEventListener('change', ev => {
        state[key] = ev.target.value = ev.target.value.trim();
        state.year = $('compareYearSelect').value = '';
        syncUrl();
        runCompare();
      });
    }
    $('comparePreset').addEventListener('change', ev => applyPreset(ev.target.value));

    $('compareStrictToggle').addEventListener('change', ev => {
      state.strict = ev.target.checked;
      syncUrl();
      runCompare();
    });

    $('compareScopeGroup').addEventListener('click', ev => {
      const btn = ev.target.closest('[data-scope]');
      if (!btn || btn.dataset.scope === state.scope) return;
      state.scope = btn.dataset.scope;
      $('compareScopeGroup').querySelectorAll('[data-scope]').forEach(b => {
        const act = b.dataset.scope === state.scope;
        b.classList.toggle('is-active', act);
        b.setAttribute('aria-pressed', String(act));
      });
      syncUrl();
      runCompare();
    });

    $('compareClearPlayers').onclick = () => {
      searchInput.value = '';
      hideResults();
      setPlayers([]);
    };

    const refreshReport = () => { syncUrl(); runCompare(); };
    $('compareLegacyReset').addEventListener('click', event => {
      state.exclusions = [];
      state.excludePrelim = $('compareExcludePrelim').checked = false;
      state.ratingSystem = $('compareRatingSystem').value = 'goratings';
      if (event.currentTarget.dataset.clearDates === 'true') {
        state.from = state.to = $('compareFrom').value = $('compareTo').value = '';
      }
      refreshReport();
    });
    $('compareRatingSystem').addEventListener('change', event => {
      state.ratingSystem = event.target.value;
      refreshReport();
    });
    $('compareExcludePrelim').addEventListener('change', event => {
      state.excludePrelim = event.target.checked;
      refreshReport();
    });
    $('compareEventSearch').addEventListener('input', () => {
      if (lastPayload?.advanced) renderSandbox(lastPayload);
    });
    $('compareExcludeChips').addEventListener('change', event => {
      const id = event.target.dataset.excludeId;
      if (!id) return;
      state.exclusions = event.target.checked ? [...state.exclusions, id] : state.exclusions.filter(tid => tid !== id);
      refreshReport();
    });
    $('btnCompareResetExclude').addEventListener('click', () => {
      state.exclusions = [];
      state.excludePrelim = $('compareExcludePrelim').checked = false;
      refreshReport();
    });
    $('compareGroupMode').addEventListener('change', event => {
      state.groupMode = event.target.value;
      syncUrl();
      if (lastPayload?.advanced) renderGroups(lastPayload, true);
    });
    $('compareCustomGroups').addEventListener('change', event => {
      const id = event.target.dataset.groupPlayer;
      if (!id || !lastPayload?.advanced) return;
      const name = event.target.value = event.target.value.trim();
      if (name) state.assignments.set(id, name);
      else state.assignments.delete(id);
      syncUrl();
      renderGroups(lastPayload);
    });
    window.GoCompareExport.bind({
      current: () => lastPayload?.advanced && {data: lastPayload, groups: groupReport(lastPayload),
        tiers: TIERS, footnote: $('compareFootnote').textContent},
      setStatus,
    });

    $('compareOverviewTable').querySelectorAll('th.is-sortable').forEach(th => {
      th.onclick = () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) state.sortDir *= -1;
        else { state.sortKey = key; state.sortDir = -1; }
        if (lastPayload) renderOverviewTable(lastPayload.players, lastPayload.advanced);
      };
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    window.GoViewerTheme?.init?.();
    readUrl();
    $('compareStrictToggle').checked = state.strict;
    $('compareFrom').value = state.from;
    $('compareTo').value = state.to;
    $('compareRatingSystem').value = state.ratingSystem;
    $('compareGroupMode').value = state.groupMode;
    $('compareExcludePrelim').checked = state.excludePrelim;
    if (state.year) {
      $('compareYearSelect').add(new Option(state.year + ' 年', state.year, true, true));
    }
    $('compareScopeGroup').querySelectorAll('[data-scope]').forEach(b => {
      const act = b.dataset.scope === state.scope;
      b.classList.toggle('is-active', act);
      b.setAttribute('aria-pressed', String(act));
    });
    renderChips();
    bindEvents();
    if (state.players.length >= 2) runCompare();
  });
})();
