/* 人物档案独立目录页（players.html）：
 * 预建索引、多维筛选、相关性分级排序、命中高亮、分页与 URL 状态同步，
 * 并兼容公开版只读浏览与本地查看器编辑模式。
 */
(function () {
  'use strict';
  const M = window.GoViewerModel;
  const E = M.escape;
  const Flags = window.GoViewerFlags;
  const dataClient = window.GoStatsDataClient;
  const isPublic = !!(dataClient && dataClient.isPublic);

  const PRIMARY_COUNTRIES = new Set(['CHN', 'KOR', 'JPN', 'TPE']);
  const VALID_SORTS = new Set(['default', 'name_asc', 'birth_desc', 'birth_asc', 'status']);
  const VALID_SIZES = new Set([50, 100]);
  const URL_KEYS = ['q', 'country', 'kiin', 'status', 'sort', 'page', 'size'];
  const byName = new Intl.Collator('zh-Hans-CN');
  const graphemes = new Intl.Segmenter();
  const formatCount = new Intl.NumberFormat('zh-CN');
  const STATUS_META = {
    verified: {label: '已核实', order: 0, cls: 'players-status-badge--verified'},
    pending: {label: '待核', order: 1, cls: 'players-status-badge--pending'},
    unverified: {label: '未核实', order: 2, cls: 'players-status-badge--unverified'},
  };

  const els = {
    main: document.getElementById('playersMain'),
    toolbar: document.querySelector('.players-toolbar-card'),
    headerCount: document.getElementById('playersHeaderCount'),
    createBtn: document.getElementById('playersCreateBtn'),
    editToggle: document.getElementById('playersEditToggle'),
    statusBar: document.getElementById('playersStatusBar'),
    statusText: document.getElementById('playersStatusText'),
    retryBtn: document.getElementById('playersRetryBtn'),
    search: document.getElementById('playersSearch'),
    searchClear: document.getElementById('playersSearchClear'),
    sort: document.getElementById('playersSort'),
    pageSize: document.getElementById('playersPageSize'),
    countryPills: document.getElementById('playersCountryPills'),
    countrySelect: document.getElementById('playersCountrySelect'),
    kiinSelect: document.getElementById('playersKiinSelect'),
    statusSelect: document.getElementById('playersStatusSelect'),
    resetBtn: document.getElementById('playersResetBtn'),
    rangeSummary: document.getElementById('playersRangeSummary'),
    statusColHead: document.getElementById('playersStatusColHead'),
    tbody: document.getElementById('playersTbody'),
    empty: document.getElementById('playersEmpty'),
    emptyText: document.getElementById('playersEmptyText'),
    emptyResetBtn: document.getElementById('playersEmptyResetBtn'),
    pagination: document.getElementById('playersPagination'),
    formDialog: document.getElementById('playersFormDialog'),
    form: document.getElementById('playersForm'),
    formTitle: document.getElementById('playersFormTitle'),
    formFields: document.getElementById('playersFormFields'),
    formSimilar: document.getElementById('playersFormSimilar'),
    formStatus: document.getElementById('playersFormStatus'),
    formClose: document.getElementById('playersFormClose'),
    formCancel: document.getElementById('playersFormCancel'),
    formSubmit: document.getElementById('playersFormSubmit'),
  };

  const state = {
    indexed: [],
    editMode: false,
    editorMeta: null,
    activeForm: null,
    saving: false,
    kbdIndex: -1,
    debounceTimer: null,
    filters: {
      q: '',
      country: '',
      kiin: '',
      status: '',
      sort: 'default',
      page: 1,
      size: 50,
    },
  };

  function normText(value) {
    return String(value || '').normalize('NFKC').toLocaleLowerCase().trim();
  }

  function splitCamel(value) {
    return String(value || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  }

  function normalizeStatus(value) {
    const raw = normText(value);
    if (!raw || raw === 'unverified' || raw === '未核实') return 'unverified';
    if (raw === 'verified' || raw === '已核实') return 'verified';
    if (raw === '部分核实' || raw.includes('待核') || raw === 'pending' || raw === 'needs_review') return 'pending';
    return 'unverified';
  }

  function parseBirthYear(value) {
    const match = String(value || '').match(/^(\d{4})/);
    return match ? Number(match[1]) : null;
  }

  function parseNameAliasesField(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.map(v => String(v || '').trim()).filter(Boolean);
    const text = String(raw).trim();
    if (!text) return [];
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed.map(v => String(v || '').trim()).filter(Boolean);
      } catch (_) {}
    }
    return text.split(/[\r\n,，、;；]+/).map(v => v.trim()).filter(Boolean);
  }

  function buildIndex(players, aliases) {
    const idAliasesMap = new Map();
    const idMap = (aliases && aliases.ids) || {};
    for (const [aliasId, targetId] of Object.entries(idMap)) {
      if (!targetId) continue;
      if (!idAliasesMap.has(targetId)) idAliasesMap.set(targetId, []);
      idAliasesMap.get(targetId).push(aliasId);
    }
    const namesMap = (aliases && aliases.names) || {};

    return (players || []).map(p => {
      const nameZh = String(p.name_zh || '').trim();
      const nameNative = String(p.name_native || '').trim();
      const nameRomanized = String(p.name_romanized || '').trim();
      const normNameZh = normText(nameZh);
      const normNative = normText(nameNative);
      const normRomanized = normText(nameRomanized);
      const normId = normText(p.id);

      const aliasDisplay = [];
      const seenDisplay = new Set([normNameZh]);
      const pushAlias = value => {
        const clean = String(value || '').trim();
        const key = normText(clean);
        if (!clean || !key || seenDisplay.has(key)) return;
        seenDisplay.add(key);
        aliasDisplay.push({raw: clean, norm: key, compact: key.replace(/\s/g, ''), spaced: normText(splitCamel(clean))});
      };

      for (const a of (namesMap[p.id] || [])) pushAlias(a);
      for (const a of parseNameAliasesField(p.name_aliases)) pushAlias(a);
      if (nameNative && nameNative !== nameZh) pushAlias(nameNative);
      if (nameRomanized && nameRomanized !== nameZh && nameRomanized !== nameNative) pushAlias(nameRomanized);
      for (const extra of [p.name_en, p.name_ko, p.name_ja]) {
        if (extra) pushAlias(extra);
      }

      const idAliases = (idAliasesMap.get(p.id) || []).map(normText).filter(Boolean);
      const countryCode = Flags ? Flags.normalize(p.nationality) : String(p.nationality || '').trim().toUpperCase();
      const countryInfo = Flags ? Flags.info(p.nationality) : {code: countryCode || 'UNK', name: countryCode || '—'};
      const kiin = String(p.default_kiin || '').trim();
      const rank = String(p.default_rank || '').trim();
      const birthDate = String(p.birth_date || '').trim();
      const birthYear = parseBirthYear(birthDate);
      const statusKey = normalizeStatus(p.verification_status);

      let completeness = 0;
      if (kiin) completeness += 3;
      if (birthDate) completeness += 2;
      if (rank) completeness += 2;
      if (countryCode && countryCode !== 'UNK') completeness += 1;
      if (nameNative) completeness += 1;

      const haystackParts = [
        normNameZh,
        normText(splitCamel(nameZh)),
        normNative,
        normRomanized,
        normText(splitCamel(nameRomanized)),
        normId,
        ...aliasDisplay.flatMap(a => [a.norm, a.spaced]),
        ...idAliases,
      ].filter(Boolean);

      return {
        raw: p,
        id: String(p.id || ''),
        nameZh,
        nameNative,
        nameRomanized,
        normNameZh,
        normNameZhCompact: normNameZh.replace(/\s/g, ''),
        normNameZhSpaced: normText(splitCamel(nameZh)),
        normId,
        aliases: aliasDisplay,
        idAliases,
        haystack: haystackParts.flatMap(part => [part, part.replace(/\s/g, '')]).join('\n'),
        countryCode: countryCode || 'UNK',
        countryName: countryInfo.name || '—',
        kiin,
        rank,
        birthDate,
        birthYear,
        statusKey,
        completeness,
        matchCount: Number(p.match_count) || 0,
      };
    });
  }

  function scoreEntry(entry, qNorm) {
    const compact = qNorm.replace(/\s/g, '');
    if (!entry.haystack.includes(qNorm) && !entry.haystack.includes(compact)) return null;

    if (entry.normNameZh === qNorm) return {score: 100, matchedAlias: ''};
    if (entry.normNameZhCompact.startsWith(compact) || entry.normNameZhSpaced.startsWith(qNorm)) {
      return {score: 80, matchedAlias: ''};
    }

    for (const alias of entry.aliases) {
      if (alias.spaced.startsWith(qNorm) || alias.compact.startsWith(compact)) {
        const showBadge = alias.raw !== entry.nameNative;
        return {score: 65, matchedAlias: showBadge ? alias.raw : ''};
      }
    }

    if (entry.normNameZhCompact.includes(compact) || entry.normNameZhSpaced.includes(qNorm)) {
      return {score: 45, matchedAlias: ''};
    }

    for (const alias of entry.aliases) {
      if (alias.spaced.includes(qNorm) || alias.compact.includes(compact)) {
        const showBadge = alias.raw !== entry.nameNative;
        return {score: 25, matchedAlias: showBadge ? alias.raw : ''};
      }
    }

    if (entry.normId.includes(qNorm) || entry.idAliases.some(id => id.includes(qNorm))) {
      return {score: 25, matchedAlias: ''};
    }

    return null;
  }

  function highlightText(text, query) {
    const source = String(text || '');
    const q = normText(query).replace(/\s/g, '');
    if (!q || !source) return E(source);
    let normalized = '';
    const offsets = [];
    for (const {segment, index} of graphemes.segment(source)) {
      const part = normText(segment);
      normalized += part;
      for (let i = 0; i < part.length; i++) offsets.push([index, index + segment.length]);
    }
    const match = normalized.indexOf(q);
    if (match < 0) return E(source);
    const [start] = offsets[match];
    const [, end] = offsets[match + q.length - 1];
    return E(source.slice(0, start))
      + `<mark class="players-hit">${E(source.slice(start, end))}</mark>`
      + E(source.slice(end));
  }

  function populateFacetOptions() {
    const countryCounts = new Map();
    const kiinCounts = new Map();
    let emptyKiinCount = 0;

    for (const item of state.indexed) {
      if (item.countryCode && item.countryCode !== 'UNK') {
        const prev = countryCounts.get(item.countryCode) || {code: item.countryCode, name: item.countryName, count: 0};
        prev.count += 1;
        countryCounts.set(item.countryCode, prev);
      }
      if (item.kiin) {
        kiinCounts.set(item.kiin, (kiinCounts.get(item.kiin) || 0) + 1);
      } else {
        emptyKiinCount += 1;
      }
    }

    const countries = [...countryCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'));
    els.countrySelect.innerHTML = '<option value="">全部地区</option>'
      + '<option value="OTHER">其他地区（非中日韩台）</option>'
      + '<option value="UNK">地区未填</option>'
      + countries.map(c => `<option value="${E(c.code)}">${E(c.name)} (${c.count})</option>`).join('');

    const kiins = [...kiinCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'));
    els.kiinSelect.innerHTML = '<option value="">全部棋院</option>'
      + kiins.map(([name, count]) => `<option value="${E(name)}">${E(name)} (${count})</option>`).join('')
      + (emptyKiinCount ? `<option value="__EMPTY__">未填棋院 (${emptyKiinCount})</option>` : '');
  }

  function readFiltersFromUrl() {
    const params = new URLSearchParams(location.search);
    state.filters.q = (params.get('q') || '').trim();
    state.filters.country = (params.get('country') || '').trim().toUpperCase();
    state.filters.kiin = (params.get('kiin') || '').trim();
    const status = params.get('status');
    state.filters.status = !isPublic && (Object.hasOwn(STATUS_META, status) || status === 'incomplete') ? status : '';
    const sortParam = (params.get('sort') || 'default').trim();
    state.filters.sort = VALID_SORTS.has(sortParam) && (!isPublic || sortParam !== 'status') ? sortParam : 'default';
    const sizeParam = Number(params.get('size'));
    state.filters.size = VALID_SIZES.has(sizeParam) ? sizeParam : 50;
    const pageParam = Number(params.get('page'));
    state.filters.page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  }

  function syncUrl() {
    const params = new URLSearchParams(location.search);
    for (const key of URL_KEYS) params.delete(key);
    const f = state.filters;
    if (f.q) params.set('q', f.q);
    if (f.country) params.set('country', f.country);
    if (f.kiin) params.set('kiin', f.kiin);
    if (f.status) params.set('status', f.status);
    if (f.sort && f.sort !== 'default') params.set('sort', f.sort);
    if (f.size !== 50) params.set('size', String(f.size));
    if (f.page > 1) params.set('page', String(f.page));
    const search = params.toString();
    const nextUrl = location.pathname + (search ? '?' + search : '') + location.hash;
    history.replaceState({...history.state, playersEditMode: state.editMode}, '', nextUrl);
  }

  function syncControlsFromState() {
    const f = state.filters;
    if (els.search.value.trim() !== f.q) els.search.value = f.q;
    els.searchClear.hidden = !f.q;
    els.sort.value = (f.sort === 'status' && !state.editMode) ? 'default' : f.sort;
    els.pageSize.value = String(f.size);
    els.countrySelect.value = [...els.countrySelect.options].some(o => o.value === f.country) ? f.country : '';
    els.kiinSelect.value = [...els.kiinSelect.options].some(o => o.value === f.kiin) ? f.kiin : '';
    if (els.statusSelect) els.statusSelect.value = f.status;

    for (const pill of els.countryPills.querySelectorAll('.players-pill')) {
      const val = pill.dataset.country || '';
      const active = val === f.country || (val === '' && !f.country);
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    const hasActiveFilters = Boolean(f.q || f.country || f.kiin || (state.editMode && f.status) || f.sort !== 'default');
    els.resetBtn.hidden = !hasActiveFilters;
    els.emptyResetBtn.hidden = !hasActiveFilters;
  }

  function compareEntries(a, b, sortKey, hasQuery) {
    if (hasQuery && a._score !== b._score) return b._score - a._score;
    if (sortKey === 'name_asc') {
      return byName.compare(a.nameZh, b.nameZh) || a.id.localeCompare(b.id);
    }
    if (sortKey === 'birth_desc') {
      if (a.birthYear === null && b.birthYear === null) return a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN');
      if (a.birthYear === null) return 1;
      if (b.birthYear === null) return -1;
      return (b.birthYear - a.birthYear) || b.birthDate.localeCompare(a.birthDate) || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN');
    }
    if (sortKey === 'birth_asc') {
      if (a.birthYear === null && b.birthYear === null) return a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN');
      if (a.birthYear === null) return 1;
      if (b.birthYear === null) return -1;
      return (a.birthYear - b.birthYear) || a.birthDate.localeCompare(b.birthDate) || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN');
    }
    if (sortKey === 'status') {
      const diff = STATUS_META[a.statusKey].order - STATUS_META[b.statusKey].order;
      if (diff !== 0) return diff;
    }
    // 默认排序：已核实优先 -> 核心信息完整度降序 -> 中文姓名稳定排序
    const statusDiff = STATUS_META[a.statusKey].order - STATUS_META[b.statusKey].order;
    if (statusDiff !== 0) return statusDiff;
    if (b.completeness !== a.completeness) return b.completeness - a.completeness;
    return b.matchCount - a.matchCount || byName.compare(a.nameZh, b.nameZh) || a.id.localeCompare(b.id);
  }

  function applyFiltersAndRender() {
    clearTimeout(state.debounceTimer);
    const f = state.filters;
    const qNorm = normText(f.q);
    const matched = [];

    for (const item of state.indexed) {
      if (f.country) {
        if (f.country === 'OTHER') {
          if (PRIMARY_COUNTRIES.has(item.countryCode) || item.countryCode === 'UNK') continue;
        } else if (item.countryCode !== f.country) {
          continue;
        }
      }
      if (f.kiin) {
        if (f.kiin === '__EMPTY__') {
          if (item.kiin) continue;
        } else if (item.kiin !== f.kiin) {
          continue;
        }
      }
      if (state.editMode && f.status) {
        if (f.status === 'incomplete') {
          if (item.kiin && item.birthDate) continue;
        } else if (item.statusKey !== f.status) {
          continue;
        }
      }

      if (qNorm) {
        const hit = scoreEntry(item, qNorm);
        if (!hit) continue;
        matched.push({...item, _score: hit.score, _matchedAlias: hit.matchedAlias});
      } else {
        matched.push(item);
      }
    }

    const effectiveSort = (f.sort === 'status' && !state.editMode) ? 'default' : f.sort;
    if (qNorm || effectiveSort !== 'default') {
      matched.sort((a, b) => compareEntries(a, b, effectiveSort, Boolean(qNorm)));
    }

    const total = matched.length;
    const pages = Math.max(1, Math.ceil(total / f.size));
    if (f.page > pages) f.page = pages;
    if (f.page < 1) f.page = 1;

    syncControlsFromState();
    syncUrl();

    const start = (f.page - 1) * f.size;
    const slice = matched.slice(start, start + f.size);
    renderRows(slice, total, start, pages);
  }

  function renderRows(rows, total, start, pages) {
    const totalAll = formatCount.format(state.indexed.length);
    const isFiltered = Boolean(state.filters.q || state.filters.country || state.filters.kiin || (state.editMode && state.filters.status));
    els.headerCount.textContent = isFiltered ? `筛选命中 ${formatCount.format(total)} / ${totalAll} 人` : `共 ${totalAll} 人`;

    if (!rows.length) {
      els.tbody.innerHTML = '';
      els.rangeSummary.textContent = '共 0 人';
      els.emptyText.textContent = '没有找到匹配的人物档案。';
      els.empty.hidden = false;
      els.pagination.hidden = true;
      state.kbdIndex = -1;
      return;
    }

    els.empty.hidden = true;
    const end = Math.min(total, start + rows.length);
    els.rangeSummary.textContent = `第 ${formatCount.format(start + 1)}–${formatCount.format(end)} 条 / 共 ${formatCount.format(total)} 人`;

    const q = state.filters.q;
    els.tbody.innerHTML = rows.map((item, idx) => {
      const href = `player.html?id=${encodeURIComponent(item.id)}`;
      const flagHtml = item.countryCode && item.countryCode !== 'UNK' && Flags
        ? Flags.html(item.raw.nationality)
        : '<span class="players-country-empty" aria-label="地区未填">—</span>';
      const subName = item.nameNative && item.nameNative !== item.nameZh
        ? item.nameNative
        : (item.nameRomanized && item.nameRomanized !== item.nameZh ? item.nameRomanized : '');
      const statusInfo = STATUS_META[item.statusKey] || STATUS_META.unverified;

      return `<tr data-player-href="${E(href)}" data-row-index="${idx}">
        <td class="players-col-country"><span class="players-country-box">${flagHtml}</span></td>
        <td class="players-name-cell">
          <div class="players-name-main">
            <a class="players-name-link" href="${E(href)}">${highlightText(item.nameZh || item.id, q)}</a>
            ${subName ? `<span class="players-name-sub">${highlightText(subName, q)}</span>` : ''}
          </div>
          ${item._matchedAlias ? `<span class="players-alias-hit">匹配别名：${highlightText(item._matchedAlias, q)}</span>` : ''}
        </td>
        <td data-label="所属棋院" class="${item.kiin ? '' : 'players-cell-muted'}">${item.kiin ? E(item.kiin) : '—'}</td>
        <td data-label="默认段位" class="players-rank-cell ${item.rank ? '' : 'players-cell-muted'}">${item.rank ? E(item.rank) : '—'}</td>
        <td data-label="出生日期" class="players-birth-cell ${item.birthDate ? '' : 'players-cell-muted'}">${item.birthDate ? E(item.birthDate) : '—'}</td>
        ${state.editMode ? `<td data-label="状态" class="players-col-status"><span class="players-status-badge ${statusInfo.cls}">${statusInfo.label}</span></td>` : ''}
        <td class="players-action-cell">
          <span class="players-action-wrap">
            ${state.editMode ? `<button type="button" class="btn btn-sm" data-player-edit="${E(item.id)}">编辑</button>` : ''}
            <span class="players-row-arrow" aria-hidden="true">→</span>
          </span>
        </td>
      </tr>`;
    }).join('');

    state.kbdIndex = -1;
    renderPagination(state.filters.page, pages);
  }

  function renderPagination(current, pages) {
    if (pages <= 1) {
      els.pagination.hidden = true;
      els.pagination.innerHTML = '';
      return;
    }
    els.pagination.hidden = false;

    const nums = new Set([1, pages, current - 2, current - 1, current, current + 1, current + 2]);
    const sorted = [...nums].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);

    const parts = [];
    parts.push(`<button type="button" class="players-page-btn" data-page="1" ${current <= 1 ? 'disabled' : ''}>首页</button>`);
    parts.push(`<button type="button" class="players-page-btn" data-page="${current - 1}" ${current <= 1 ? 'disabled' : ''}>上一页</button>`);
    let prev = 0;
    for (const n of sorted) {
      if (prev && n - prev > 1) parts.push('<span class="players-page-ellipsis" aria-hidden="true">…</span>');
      parts.push(`<button type="button" class="players-page-btn${n === current ? ' is-current' : ''}" data-page="${n}"${n === current ? ' aria-current="page"' : ''}>${n}</button>`);
      prev = n;
    }
    parts.push(`<button type="button" class="players-page-btn" data-page="${current + 1}" ${current >= pages ? 'disabled' : ''}>下一页</button>`);
    parts.push(`<button type="button" class="players-page-btn" data-page="${pages}" ${current >= pages ? 'disabled' : ''}>末页</button>`);
    parts.push(`<label class="players-page-jump">跳至 <input type="number" id="playersPageJumpInput" min="1" max="${pages}" value="${current}" aria-label="跳转到指定页"> / ${pages} 页</label>`);

    els.pagination.innerHTML = parts.join('');
  }

  function showStatus(message, allowRetry = false) {
    els.statusText.textContent = message || '';
    els.statusBar.hidden = !message;
    els.retryBtn.hidden = !allowRetry;
  }

  function updateKbdSelection(nextIndex) {
    const rows = [...els.tbody.querySelectorAll('tr[data-player-href]')];
    if (!rows.length) { state.kbdIndex = -1; return; }
    const bounded = Math.max(0, Math.min(rows.length - 1, nextIndex));
    rows.forEach((tr, i) => tr.classList.toggle('is-kbd-active', i === bounded));
    state.kbdIndex = bounded;
    rows[bounded].scrollIntoView({block: 'nearest'});
  }

  function resetFilters() {
    state.filters.q = '';
    state.filters.country = '';
    state.filters.kiin = '';
    state.filters.status = '';
    state.filters.sort = 'default';
    state.filters.page = 1;
    applyFiltersAndRender();
  }

  /* ---------- 本地编辑模式与人物表单 ---------- */
  async function apiJson(url, options = {}) {
    const resp = await fetch(url, {...options, headers: {Accept: 'application/json', ...options.headers}});
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.error || data.message || `请求失败（${resp.status}）`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function setDirectory(payload) {
    state.indexed = buildIndex(payload.players, payload.playerAliases);
    state.indexed.sort((a, b) => compareEntries(a, b, 'default', false));
    populateFacetOptions();
  }

  async function ensureEditorMeta(force = false) {
    if (state.editorMeta && !force) return state.editorMeta;
    const meta = await apiJson('/api/editor?lightweight=1');
    if (!meta.token || !Array.isArray(meta.players)) throw new Error('无法读取编辑资料。');
    state.editorMeta = meta;
    return meta;
  }

  function applyEditModeUi() {
    const on = state.editMode;
    document.body.classList.toggle('edit-mode', on);
    els.editToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    els.editToggle.textContent = on ? '退出编辑' : '编辑模式';
    els.createBtn.hidden = !on;
    els.statusSelect.hidden = !on;
    els.statusColHead.hidden = !on;
    for (const opt of els.sort.querySelectorAll('[data-edit-only]')) opt.hidden = !on;
    if (!on && state.filters.sort === 'status') state.filters.sort = 'default';
    applyFiltersAndRender();
  }

  function renderFormFields(schema, record = {}) {
    els.formFields.innerHTML = schema.map(spec => {
      const key = spec.key;
      const val = spec.type === 'aliases' ? parseNameAliasesField(record[key]).join('\n') : record[key] ?? '';
      const attrs = `name="${E(key)}"${spec.required ? ' required' : ''}${spec.protected ? ' disabled' : ''}`;
      let options = null;
      if (key === 'nationality') options = [...Object.entries(Flags.countries), ['EUR', '欧洲'], ['UNK', '未知']];
      if (spec.type === 'precision') options = [['day', '日'], ['month', '月'], ['year', '年'], ['unknown', '未知']];
      if (spec.type === 'verification') options = ['已核实', '部分核实', '待核', '不适用', '未记录'].map(status => [status, status]);
      let control;
      if (options) {
        if (val && !options.some(([value]) => value === val)) options.push([val, '原值']);
        control = `<select ${attrs}><option value="">—</option>${options.map(([value, label]) =>
          `<option value="${E(value)}"${value === val ? ' selected' : ''}>${E(label)}</option>`).join('')}</select>`;
      } else if (spec.type === 'aliases' || key.endsWith('_note')) {
        control = `<textarea ${attrs} rows="3">${E(val)}</textarea>`;
      } else {
        const placeholder = spec.type === 'birthdate' ? ' placeholder="YYYY、YYYY-MM 或 YYYY-MM-DD"' : '';
        control = `<input type="text" ${attrs} value="${E(val)}"${placeholder}>`;
      }
      return `<label class="editor-field"><span>${E(spec.label)}</span>${control}</label>`;
    }).join('');
    state.activeForm.initialValues = Object.fromEntries([...els.formFields.querySelectorAll('[name]')]
      .map(field => [field.name, field.value.trim()]));
  }

  async function openCreateModal() {
    try {
      const meta = await ensureEditorMeta();
      state.activeForm = {mode: 'create'};
      els.formTitle.textContent = '新建人物档案';
      els.formSubmit.textContent = '创建人物档案';
      els.formSimilar.innerHTML = '';
      els.formStatus.textContent = '';
      renderFormFields(meta.schemas.players);
      if (!els.formDialog.open) els.formDialog.showModal();
      els.formFields.querySelector('input,textarea')?.focus();
    } catch (error) {
      showStatus(error.message || '无法加载新建表单。');
    }
  }

  async function openEditModal(playerId) {
    try {
      const data = await apiJson(`/api/records/players/${encodeURIComponent(playerId)}`);
      state.activeForm = {
        mode: 'edit',
        id: playerId,
        revision: data.revision,
      };
      els.formTitle.textContent = `编辑人物档案 · ${(data.record && data.record.name_zh) || playerId}`;
      els.formSubmit.textContent = '保存修改';
      els.formSimilar.innerHTML = '';
      els.formStatus.textContent = '';
      renderFormFields(data.fields, data.record);
      if (!els.formDialog.open) els.formDialog.showModal();
      els.formFields.querySelector('input,textarea')?.focus();
    } catch (error) {
      showStatus(error.message || '无法读取该人物档案。');
    }
  }

  async function submitPlayerForm(confirmDuplicate = false) {
    if (!state.activeForm || state.saving) return;
    const form = state.activeForm;
    const fields = {};
    for (const el of els.formFields.querySelectorAll('[name]:not(:disabled)')) {
      const name = el.name;
      const rawVal = el.value.trim();
      if (rawVal === form.initialValues[name]) continue;
      if (name === 'name_aliases') {
        const list = parseNameAliasesField(rawVal);
        fields[name] = list.length ? list : null;
      } else {
        fields[name] = rawVal || null;
      }
    }
    if (form.mode === 'create' && !fields.name_zh) {
      els.formStatus.textContent = '简体中文姓名不能为空。';
      return;
    }

    state.saving = true;
    for (const button of [els.formSubmit, els.formCancel, els.formClose]) button.disabled = true;
    els.formStatus.textContent = '正在保存…';
    try {
      const meta = await ensureEditorMeta();
      const headers = {'Content-Type': 'application/json', 'X-Editor-Token': meta.token};
      let response;
      if (form.mode === 'create') {
        const cleanFields = {};
        for (const [k, v] of Object.entries(fields)) {
          if (v !== null && v !== '') cleanFields[k] = v;
        }
        response = await apiJson('/api/players', {
          method: 'POST',
          headers,
          body: JSON.stringify({fields: cleanFields, confirm_duplicate: confirmDuplicate}),
        });
      } else {
        response = await apiJson('/api/records', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            table: 'players',
            id: form.id,
            revision: form.revision,
            fields,
          }),
        });
      }
      if (els.formDialog.open) els.formDialog.close();
      try {
        setDirectory(await ensureEditorMeta(true));
        applyFiltersAndRender();
        showStatus(response.refresh_pending ? '已保存。相关页面资料尚未同步。' : '');
      } catch (error) {
        showStatus('已保存。人物档案刷新失败。', true);
      }
    } catch (error) {
      if (form.mode === 'create' && error.status === 409 && Array.isArray(error.data?.similar)) {
        const list = error.data.similar;
        els.formSimilar.innerHTML = '<p class="editor-error">发现可能重名或重复的档案：</p><ul class="similar-list">'
          + list.map(item => `<li><strong>${E(item.name_zh)}</strong>${item.name_native ? ' · ' + E(item.name_native) : ''} · ${E(item.id)} · ${E(item.reason)}</li>`).join('')
          + '</ul><button type="button" class="btn btn-sm btn-gold" id="playersConfirmDuplicateBtn">确认不同人物，仍然创建</button>';
        els.formStatus.textContent = '发现重名提示，请确认后继续。';
        document.getElementById('playersConfirmDuplicateBtn')?.addEventListener('click', () => submitPlayerForm(true));
      } else {
        els.formStatus.textContent = error.message || '保存失败。';
      }
    } finally {
      state.saving = false;
      for (const button of [els.formSubmit, els.formCancel, els.formClose]) button.disabled = false;
    }
  }

  /* ---------- 事件绑定与启动 ---------- */
  function bindEvents() {
    els.search.addEventListener('input', event => {
      if (event.isComposing) return;
      const val = els.search.value.trim();
      els.searchClear.hidden = !val;
      clearTimeout(state.debounceTimer);
      state.filters.q = val;
      state.filters.page = 1;
      state.kbdIndex = -1;
      state.debounceTimer = setTimeout(applyFiltersAndRender, 120);
    });

    els.searchClear.addEventListener('click', () => {
      els.search.value = '';
      els.searchClear.hidden = true;
      state.filters.q = '';
      state.filters.page = 1;
      applyFiltersAndRender();
      els.search.focus();
    });

    els.sort.addEventListener('change', () => {
      state.filters.sort = els.sort.value;
      state.filters.page = 1;
      applyFiltersAndRender();
    });

    els.pageSize.addEventListener('change', () => {
      const nextSize = Number(els.pageSize.value);
      state.filters.size = VALID_SIZES.has(nextSize) ? nextSize : 50;
      state.filters.page = 1;
      applyFiltersAndRender();
    });

    els.countryPills.addEventListener('click', event => {
      const pill = event.target.closest('.players-pill');
      if (!pill) return;
      state.filters.country = pill.dataset.country || '';
      state.filters.page = 1;
      applyFiltersAndRender();
    });

    els.countrySelect.addEventListener('change', () => {
      state.filters.country = els.countrySelect.value;
      state.filters.page = 1;
      applyFiltersAndRender();
    });

    els.kiinSelect.addEventListener('change', () => {
      state.filters.kiin = els.kiinSelect.value;
      state.filters.page = 1;
      applyFiltersAndRender();
    });

    els.statusSelect?.addEventListener('change', () => {
      state.filters.status = els.statusSelect.value;
      state.filters.page = 1;
      applyFiltersAndRender();
    });

    els.resetBtn.addEventListener('click', resetFilters);
    els.emptyResetBtn.addEventListener('click', resetFilters);
    els.retryBtn.addEventListener('click', () => initData());

    els.tbody.addEventListener('click', event => {
      const editBtn = event.target.closest('[data-player-edit]');
      if (editBtn) {
        event.stopPropagation();
        openEditModal(editBtn.dataset.playerEdit);
        return;
      }
      if (event.target.closest('a,button')) return;
      const tr = event.target.closest('tr[data-player-href]');
      if (tr) location.href = tr.dataset.playerHref;
    });

    els.pagination.addEventListener('click', event => {
      const btn = event.target.closest('[data-page]');
      if (!btn || btn.disabled) return;
      const next = Number(btn.dataset.page);
      if (!Number.isInteger(next) || next < 1) return;
      state.filters.page = next;
      applyFiltersAndRender();
      window.scrollTo({top: 0, behavior: 'smooth'});
    });

    els.pagination.addEventListener('change', event => {
      const input = event.target.closest('#playersPageJumpInput');
      if (!input) return;
      const target = Math.max(1, Math.min(Number(input.max) || 1, Math.trunc(Number(input.value)) || 1));
      state.filters.page = target;
      applyFiltersAndRender();
      window.scrollTo({top: 0, behavior: 'smooth'});
    });

    els.editToggle?.addEventListener('click', async () => {
      if (isPublic) return;
      if (!state.editMode) {
        els.editToggle.disabled = true;
        try {
          setDirectory(await ensureEditorMeta(true));
          state.editMode = true;
          applyEditModeUi();
        } catch (error) {
          showStatus(error.message || '无法进入编辑模式。');
        } finally {
          els.editToggle.disabled = false;
        }
      } else {
        state.editMode = false;
        state.filters.status = '';
        applyEditModeUi();
      }
    });

    els.createBtn?.addEventListener('click', openCreateModal);
    els.form?.addEventListener('submit', event => { event.preventDefault(); submitPlayerForm(false); });
    els.formClose?.addEventListener('click', () => els.formDialog.close());
    els.formCancel?.addEventListener('click', () => els.formDialog.close());
    els.formDialog?.addEventListener('cancel', event => { if (state.saving) event.preventDefault(); });
    els.formDialog?.addEventListener('close', () => { state.activeForm = null; });

    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
      const focused = document.activeElement;
      const inInput = focused?.matches('input, textarea, select, [contenteditable]');
      const canNavigate = focused === els.search || (!inInput && !focused?.closest('button, a, summary'));

      if (event.key === '/' && !inInput && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        els.search.focus();
        els.search.select();
        return;
      }

      if (event.key === 'Escape' && document.activeElement === els.search) {
        if (els.search.value) {
          event.preventDefault();
          els.search.value = '';
          state.filters.q = '';
          state.filters.page = 1;
          applyFiltersAndRender();
        } else {
          els.search.blur();
        }
        return;
      }

      if (event.key === 'ArrowDown' && canNavigate) {
        event.preventDefault();
        updateKbdSelection(state.kbdIndex + 1);
        return;
      }

      if (event.key === 'ArrowUp' && canNavigate) {
        event.preventDefault();
        updateKbdSelection(state.kbdIndex <= 0 ? 0 : state.kbdIndex - 1);
        return;
      }

      if (event.key === 'Enter' && state.kbdIndex >= 0 && canNavigate) {
        const activeRow = els.tbody.querySelector(`tr[data-row-index="${state.kbdIndex}"]`);
        if (activeRow && activeRow.dataset.playerHref) {
          event.preventDefault();
          location.href = activeRow.dataset.playerHref;
        }
      }
    });
  }

  async function initData() {
    if (location.protocol === 'file:') {
      showStatus('无法直接通过 file:// 读取页面资料，请通过本地查看器服务访问。');
      return;
    }

    showStatus('');
    readFiltersFromUrl();

    try {
      const payload = isPublic
        ? await apiJson('players-directory.json')
        : await ensureEditorMeta(true).catch(() => dataClient.bootstrap());
      if (!Array.isArray(payload?.players)) throw new Error('人物档案加载失败。');
      setDirectory(payload);
      if (isPublic) {
        applyFiltersAndRender();
      } else {
        els.editToggle.hidden = !payload.token;
        state.editMode = Boolean(payload.token && history.state?.playersEditMode);
        applyEditModeUi();
      }
    } catch (error) {
      showStatus(error.message || '人物档案加载失败。', true);
    }
  }

  bindEvents();
  new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0].blockSize;
    els.main.style.setProperty('--players-toolbar-height', `${height}px`);
  }).observe(els.toolbar, {box: 'border-box'});
  initData();
})();
