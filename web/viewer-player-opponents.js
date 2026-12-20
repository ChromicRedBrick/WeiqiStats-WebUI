(function () {
  'use strict';

  const M = window.GoViewerModel;
  const E = M.escape;
  const flags = window.GoViewerFlags;
  const client = window.GoStatsDataClient;
  const $ = id => document.getElementById('opponents' + id);
  const url = new URL(location.href);
  const id = url.searchParams.get('id')?.trim();
  const pageSize = 25;
  const minCompleted = 5;
  const formatNumber = new Intl.NumberFormat('zh-CN');
  const formatPercent = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 1});
  const formatRate = value => value == null ? '—' : formatPercent.format(value);
  const normalize = value => String(value || '').normalize('NFKC').toLowerCase();
  const recent = (a, b) => (b.last_date || '').localeCompare(a.last_date || '');
  const byCompleted = (a, b) => b.completed - a.completed || b.total - a.total
    || (b.unofficial_uncounted || 0) - (a.unofficial_uncounted || 0) || b.summary_only - a.summary_only;
  const sorts = {
    total: byCompleted,
    wins: (a, b) => b.a_wins - a.a_wins,
    losses: (a, b) => b.b_wins - a.b_wins,
    winrate: (a, b) => (b.a_win_rate ?? -1) - (a.a_win_rate ?? -1),
    recent,
  };
  const outcomes = [
    ['no_result', '无胜负'], ['other_results', '和棋等'], ['scheduled', '待赛'],
    ...(!(window.GoStatsDataClient && window.GoStatsDataClient.isPublic) ? [['pending', '赛果待补'], ['review', '统计待核']] : []),
  ];
  let playerId = id;
  let items = [];
  let showAll = url.searchParams.get('all') === '1';
  let pendingAll = showAll;
  let page = Math.max(1, Number.parseInt(url.searchParams.get('page'), 10) || 1);
  const search = $('Search');
  const sort = $('Sort');
  const all = $('All');
  const unofficial = $('IncludeUnofficial');
  let includeUnofficial = url.searchParams.get('include_unofficial') !== '0';
  unofficial.checked = includeUnofficial;
  all.checked = showAll;
  search.value = url.searchParams.get('q') || '';
  if (Object.hasOwn(sorts, url.searchParams.get('sort'))) sort.value = url.searchParams.get('sort');

  function playerName(player) {
    return player.name_zh || player.name_native || player.romanized || player.id;
  }

  function syncUrl() {
    const params = new URLSearchParams({id: playerId});
    if (!includeUnofficial) params.set('include_unofficial', '0');
    if (showAll) params.set('all', '1');
    if (search.value.trim()) params.set('q', search.value.trim());
    if (sort.value !== 'total') params.set('sort', sort.value);
    if (page > 1) params.set('page', page);
    url.search = params;
    history.replaceState(null, '', url);
  }

  function pairLink(opponent, view) {
    const params = new URLSearchParams({a: playerId, b: opponent.id});
    if (!includeUnofficial) params.set('include_unofficial', '0');
    if (view === 'series') params.set('view', 'series');
    return E('head-to-head.html?' + params);
  }

  function opponentRow(opponent) {
    const name = E(playerName(opponent));
    const unoffUncounted = opponent.unofficial_uncounted || 0;
    const identity = opponent.known ? `<a href="${pairLink(opponent, (opponent.total || unoffUncounted) ? 'games' : 'series')}">${name}</a>` : name;
    const notes = outcomes.filter(([key]) => opponent[key]).map(([key, label]) =>
      `<span>${label} ${formatNumber.format(opponent[key])}</span>`);
    if (unoffUncounted) {
      notes.push(`<span>${opponent.total ? '非正式（不计战绩）' : '仅非正式（不计战绩）'} ${formatNumber.format(unoffUncounted)}</span>`);
    }
    if (opponent.summary_only) {
      const text = `仅有系列赛摘要 ${formatNumber.format(opponent.summary_only)}`;
      notes.push(opponent.known ? `<span><a href="${pairLink(opponent, 'series')}">${text}</a></span>` : `<span>${text}</span>`);
    }
    return `<tr role="row">
      <th role="rowheader" scope="row"><div class="opponents-name">
        ${opponent.nationality ? flags.html(opponent) : ''}
        <div>${identity}${M.currentRankHtml(opponent, 'games')}${window.GoViewerDeceased.badge(opponent)}${opponent.default_kiin ? `<small>${E(opponent.default_kiin)}</small>` : ''}</div>
      </div></th>
      <td role="cell" data-mobile-label="已完成">${formatNumber.format(opponent.completed)}</td>
      <td role="cell" data-mobile-label="有记录">${formatNumber.format(opponent.total)}</td>
      <td role="cell" data-mobile-label="胜">${formatNumber.format(opponent.a_wins)}</td>
      <td role="cell" data-mobile-label="负">${formatNumber.format(opponent.b_wins)}</td>
      <td role="cell" data-mobile-label="胜率">${formatRate(opponent.a_win_rate)}</td>
      <td role="cell" class="opponents-outcomes">${notes.join('')}</td>
      <td role="cell">${E(opponent.last_date_label || '—')}</td>
    </tr>`;
  }

  function renderList() {
    const term = normalize(search.value.trim());
    const filtered = items.filter(item => !term || item.searchText.includes(term));
    filtered.sort((a, b) => sorts[sort.value](a, b) || byCompleted(a, b)
      || playerName(a).localeCompare(playerName(b), 'zh-CN') || a.id.localeCompare(b.id));
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    page = window.GoViewerUI.pager.state({page, pages}).page;
    const offset = (page - 1) * pageSize;
    const rows = filtered.slice(offset, offset + pageSize);
    $('TableWrap').hidden = !rows.length;
    $('Rows').innerHTML = rows.map(opponentRow).join('');
    $('Range').textContent = rows.length
      ? `第 ${formatNumber.format(offset + 1)}–${formatNumber.format(offset + rows.length)} 位，共 ${formatNumber.format(filtered.length)} 位对手`
      : term ? '没有匹配的对手。' : showAll ? '暂无交锋记录。' : '暂无符合条件的对手。';
    $('Pager').hidden = pages <= 1;
    window.GoViewerUI.pager.update({prev: $('Prev'), next: $('Next'), info: $('Page')}, {
      page, pages, onPageChange(target) { page = target; renderList(); },
    });
    syncUrl();
  }

  function renderOverview(player) {
    const name = playerName(player);
    const title = `${name}的历史交锋`;
    $('Title').innerHTML = `${player.nationality ? flags.html(player) : ''}<span>${E(title)}</span>${window.GoViewerDeceased.badge(player)}`;
    document.title = `${title} · 经纬·WeiqiStats`;
    let wins = 0, losses = 0, completed = 0;
    for (const item of items) {
      wins += item.a_wins;
      losses += item.b_wins;
      completed += item.completed;
    }
    const figures = [
      ['交锋对手', formatNumber.format(items.length)], ['已完成单局', formatNumber.format(completed)],
      ['胜', formatNumber.format(wins)], ['负', formatNumber.format(losses)],
      ['胜率', formatRate(wins + losses ? wins / (wins + losses) : null)],
    ];
    $('Overview').innerHTML = figures.map(([label, value]) => `<li><strong>${value}</strong><span>${label}</span></li>`).join('');
    $('Scope').textContent = `${showAll ? '全部对手' : `已完成至少 ${minCompleted} 局的对手`} · 胜率按有胜负的单局计算。`;
  }

  async function load(loadAll = showAll) {
    const status = $('Status');
    const retry = $('Retry');
    if (!id) {
      status.textContent = '请从人物档案打开历史交锋。';
      return;
    }
    status.hidden = false;
    status.dataset.tone = 'loading';
    status.textContent = '正在读取历史交锋…';
    retry.hidden = true;
    all.disabled = unofficial.disabled = true;
    pendingAll = loadAll;
    try {
      const payload = await client.opponents({player_id: playerId, all: 1,
        include_unofficial: unofficial.checked ? undefined : 0,
        min_completed: loadAll ? undefined : minCompleted});
      if (payload && payload.limit !== null && !client.isPublic) {
        status.dataset.tone = 'error';
        status.textContent = '请重启查看器后查看历史交锋。';
        retry.hidden = false;
        return;
      }
      playerId = payload.player.id;
      const profile = $('Profile');
      if (includeUnofficial !== unofficial.checked) page = 1;
      includeUnofficial = unofficial.checked;
      profile.href = `player.html?id=${encodeURIComponent(playerId)}${includeUnofficial ? '' : '&include_unofficial=0'}#h2h`;
      profile.textContent = payload.player.name_zh || playerId;
      profile.hidden = false;
      $('ProfileSep').hidden = false;
      items = payload.items.map(item => ({...item, searchText: [item.id, item.name_zh,
        item.name_native, item.romanized, ...(item.aliases || [])].map(normalize).join('\n')}));
      if (showAll !== loadAll) page = 1;
      all.checked = showAll = loadAll;
      search.disabled = sort.disabled = !items.length;
      renderOverview(payload.player);
      $('Content').hidden = false;
      renderList();
      status.hidden = true;
    } catch (error) {
      all.checked = showAll;
      status.dataset.tone = 'error';
      status.textContent = error.status === 404 ? '找不到这名棋手。' : '历史交锋加载失败，请重试。';
      retry.hidden = error.status === 404;
    } finally {
      all.disabled = unofficial.disabled = false;
    }
  }

  for (const [control, event] of [[search, 'input'], [sort, 'change']]) {
    control.addEventListener(event, () => { page = 1; renderList(); });
  }
  unofficial.addEventListener('change', () => load(showAll));
  all.addEventListener('change', () => load(all.checked));
  $('Retry').addEventListener('click', () => load(pendingAll));
  load();
}());
