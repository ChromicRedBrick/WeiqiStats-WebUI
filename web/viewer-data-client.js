/* 统一数据访问层：本地按需与公开按需共用一套异步契约。
 *
 * - local-lazy（本地 HTTP）：读取 /api/page-data/* 按需加载届次与表格检索；
 * - public：请求 /api/v1/*，按届次、轮次、检索、棋手、棋谱按需读取。
 *
 * 目录索引来自 data/tournaments_index.js；届次数据按需读取并以
 * window.ALL_TOURNAMENTS_DATA 作为“已载入届次缓存”（不再是整库快照）。
 * 约定：所有方法返回 Promise；失败抛出带可读消息的 Error；同一届次的并发请求
 * 合并为一次；赛事缓存上限 10 届或 30 MiB（先到者为准）；数据版本变化时派发
 * go-stats:version-changed，调用方据此提示刷新。
 */
(function (root) {
  'use strict';
  const PUBLIC = root.GO_STATS_DATA_MODE === 'public';
  const MODE = PUBLIC ? 'public' : 'local-lazy';
  const API = '/api/v1';
  const LOCAL_PAGE_API = '/api/page-data';
  const MAX_EDITIONS = 10;
  const MAX_EDITION_BYTES = 30 * 1024 * 1024;
  const MAX_QUERY_CACHE = 30;
  const ROSTER_PAGE = 100;
  const ROUND_PAGE = 100;

  const state = {
    version: null,
    inflight: new Map(),
    editions: new Map(),
    editionBytes: 0,
    catalogPages: new Map(),
    catalogCache: new Map(),
    cachedTournamentEditions: new Map(),
    cachedOptions: null,
    optionsPromise: null,
    catalogMeta: null,
    bootstrapPromise: null,
    compactBootstrapPromise: null,
    queryCache: new Map(),
    queryInflight: new Map(),
    queryEpoch: 0,
  };

  function rememberQuery(key, payload) {
    if (state.queryCache.has(key)) state.queryCache.delete(key);
    state.queryCache.set(key, payload);
    while (state.queryCache.size > MAX_QUERY_CACHE) {
      const oldest = state.queryCache.keys().next().value;
      state.queryCache.delete(oldest);
    }
    return payload;
  }

  function cachedQuery(key, loader, options) {
    if (!(options && options.fresh) && state.queryCache.has(key)) {
      const hit = state.queryCache.get(key);
      state.queryCache.delete(key);
      state.queryCache.set(key, hit);
      return Promise.resolve(hit);
    }
    // Do not share requests that one caller can cancel, or forced refreshes.
    const share = !(options?.fresh || options?.signal || options?.controller);
    if (share && state.queryInflight.has(key)) return state.queryInflight.get(key);
    const epoch = state.queryEpoch;
    const task = loader().then(payload => {
      if (epoch === state.queryEpoch) rememberQuery(key, payload);
      return payload;
    });
    if (share) {
      state.queryInflight.set(key, task);
      const clear = () => {
        if (state.queryInflight.get(key) === task) state.queryInflight.delete(key);
      };
      task.then(clear, clear);
    }
    return task;
  }

  function dataVersion(payload) {
    return payload && payload.data_version ? String(payload.data_version) : null;
  }

  function invalidateCatalog() {
    state.catalogPages.clear();
    state.catalogCache.clear();
    state.cachedTournamentEditions.clear();
    state.cachedOptions = null;
    state.optionsPromise = null;
    state.bootstrapPromise = null;
    state.compactBootstrapPromise = null;
    state.queryCache.clear();
    state.queryInflight.clear();
    state.queryEpoch += 1;
  }

  function noteVersion(payload) {
    const version = dataVersion(payload);
    if (!version) return;
    if (!state.version) { state.version = version; return; }
    if (state.version !== version) {
      const previous = state.version;
      state.version = version;
      invalidateCatalog();
      root.dispatchEvent(new CustomEvent('go-stats:version-changed',
        {detail: {previous, version}}));
    }
  }

  function query(params) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
      if (value === undefined || value === null || value === '') continue;
      search.set(key, String(value));
    }
    const text = search.toString();
    return text ? '?' + text : '';
  }

  // Matrix directory and game pages share one queue while the API is busy.
  // A deferred page retries once with the normal response contract.
  let matrixBusyUntil = 0;
  let matrixTail = Promise.resolve();

  function queuedMatrixPage(url, init) {
    const task = matrixTail.then(async () => {
      init.signal?.throwIfAborted?.();
      await new Promise(resolve => setTimeout(resolve, 80 + Math.random() * 80));
      init.signal?.throwIfAborted?.();
      return fetch(url, init);
    });
    matrixTail = task.then(() => {}, () => {});
    return task;
  }

  async function request(path, params, options) {
    const url = API + path + query(params);
    const init = {
      headers: {Accept: 'application/json'},
      cache: (options && options.fresh) ? 'no-cache' : 'default',
    };
    if (options?.signal || options?.controller) init.signal = options.signal || options.controller.signal;
    let response;
    try {
      const matrix = (path === '/catalog' && params?.matrix === 1) ||
        (path === '/matches' && params?.matrix_compact === '1' && params?.matrix_entries === '1');
      if (!matrix) {
        response = await fetch(url, init);
      } else {
        init.priority = 'low';
        if (Date.now() < matrixBusyUntil) {
          response = await queuedMatrixPage(url, init);
        } else {
          response = await fetch(url, {...init, headers: {...init.headers, 'X-Matrix-Priority': 'background'}});
          if (response.status === 202) {
            matrixBusyUntil = Date.now() + 5000;
            response = await queuedMatrixPage(url, init);
          }
        }
      }
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      throw new Error('无法连接公开资料服务，请稍后重试。');
    }
    let payload = null;
    try { payload = await response.json(); } catch (_) { payload = null; }
    if (!response.ok) {
      const message = payload && payload.error ? payload.error : 'HTTP ' + response.status;
      const failure = new Error(message);
      failure.status = response.status;
      failure.code = payload?.code;
      throw failure;
    }
    noteVersion(payload);
    return payload;
  }

  function editionSize(data) {
    try { return JSON.stringify(data).length; } catch (_) { return 0; }
  }

  function rememberEdition(id, data) {
    if (!id || !data) return;
    // 页内缓存与 window.ALL_TOURNAMENTS_DATA 保持同一份已载入届次数据。
    if (root.ALL_TOURNAMENTS_DATA) {
      root.ALL_TOURNAMENTS_DATA[id] = data;
    }
    const existing = state.editions.get(id);
    if (existing) {
      state.editionBytes -= existing.size;
      state.editions.delete(id);
    }
    const size = editionSize(data);
    if (size > MAX_EDITION_BYTES) return;           // 超大单届不进缓存
    state.editions.set(id, {data, size});
    state.editionBytes += size;
    while (state.editions.size > MAX_EDITIONS || state.editionBytes > MAX_EDITION_BYTES) {
      const oldest = state.editions.keys().next().value;
      if (oldest === undefined) break;
      state.editionBytes -= state.editions.get(oldest).size;
      state.editions.delete(oldest);
      if (oldest !== id && root.ALL_TOURNAMENTS_DATA) {
        delete root.ALL_TOURNAMENTS_DATA[oldest];
      }
    }
  }

  function invalidateEdition(id) {
    if (!id) return;
    const existing = state.editions.get(id);
    if (existing) {
      state.editionBytes -= existing.size;
      state.editions.delete(id);
    }
    state.inflight.delete(id);
    if (root.ALL_TOURNAMENTS_DATA) {
      delete root.ALL_TOURNAMENTS_DATA[id];
    }
  }

  function invalidateAllEditions() {
    state.editions.clear();
    state.editionBytes = 0;
    state.inflight.clear();
    state.queryCache.clear();
    state.queryInflight.clear();
    state.queryEpoch += 1;
  }

  // 兼容层：既有页面模块仍按本地接口书写（/api/head-to-head、/api/ratings/...）。
  // 公开模式下把已确认同口径的只读路径映射到 /api/v1/，避免逐文件改路径；
  // 未确认口径的旧接口（如棋谱编辑、历史、草稿）保持原样，由服务端 404 拒绝。
  const LEGACY_PATHS = {
    '/api/player-compare': '/api/v1/player-compare',
    '/api/head-to-head': '/api/v1/head-to-head',
    '/api/head-to-head/players': '/api/v1/head-to-head/players',
    '/api/head-to-head/opponents': '/api/v1/head-to-head/opponents',
    '/api/ratings/player-archive': '/api/v1/ratings/player-archive',
  };
  function legacySgfPayload(payload) {
    const match = payload.match || {};
    const meta = (payload.sgf && payload.sgf.meta) || null;
    const tree = payload.sgf && payload.sgf.tree;
    const label = [match.tournament_short,
      match.edition_number ? ('第' + match.edition_number + '届') : '',
      match.round_name].filter(Boolean).join(' ');
    const legacyMatch = {
      id: match.id,
      label,
      tournament: match.tournament_name,
      short_name: match.tournament_short,
      edition_number: match.edition_number,
      round_name: match.round_name,
      date: match.date,
      color_known: !!(match.black_player_id && match.white_player_id),
      black_id: match.black_player_id,
      white_id: match.white_player_id,
      black: (match.black_player || {}).name_zh,
      white: (match.white_player || {}).name_zh,
      result_method: match.result_method,
      result_type: match.result_type,
      result_detail: match.result_detail,
      winner_id: match.winner_id,
      match_number: match.match_number,
    };
    const sgf = tree && meta ? {
      id: meta.id,
      filename: null,
      board_size: meta.board_size,
      meta: {
        komi: meta.komi, rules: meta.rules, handicap: meta.handicap,
        black_name: meta.black_name, white_name: meta.white_name,
        date: meta.game_date, result: meta.result,
      },
      stats: {main_line_moves: meta.main_line_moves},
      warnings: [],
      unsupported_properties: [],
      unknown_properties: [],
      game_has_moves: !!meta.game_has_moves,
      is_current: true,
      source_url: null,
      tree,
    } : null;
    return {
      match: legacyMatch,
      protected: payload.protection || {locked: false},
      can_write: false,
      link_revision: null,
      previous: null,
      versions: [],
      current_version_id: meta ? meta.id : null,
      browsing_version_id: meta ? meta.id : null,
      comparison: null,
      sgf,
    };
  }

  if (PUBLIC && typeof root.fetch === 'function') {
    const nativeFetch = root.fetch.bind(root);
    root.fetch = function (input, init) {
      try {
        const raw = typeof input === 'string' ? input
          : (typeof URL !== 'undefined' && input instanceof URL) ? input.href
          : (input && input.url) || '';
        const url = new URL(raw, root.location.href);
        if (url.origin === root.location.origin &&
            Object.prototype.hasOwnProperty.call(LEGACY_PATHS, url.pathname)) {
          url.pathname = LEGACY_PATHS[url.pathname];
          return nativeFetch(url.toString(), init);
        }
        const method = ((init && init.method) || 'GET').toUpperCase();
        const sgfMatch = method === 'GET' && url.pathname.match(/^\/api\/sgf\/match\/([A-Za-z0-9_\-]+)$/);
        const sgfVersion = method === 'GET' && url.pathname.match(
          /^\/api\/sgf\/version\/([A-Za-z0-9_\-]+)\/([A-Za-z0-9_\-]+)$/);
        if (sgfMatch || sgfVersion) {
          const target = new URL('/api/v1/sgf/' +
            encodeURIComponent((sgfMatch || sgfVersion)[1]), root.location.href);
          target.searchParams.set('format', 'both');
          if (sgfVersion) target.searchParams.set('version', sgfVersion[2]);
          return nativeFetch(target.toString(), init).then(async response => {
            if (!response.ok) return response;
            let payload = null;
            try { payload = await response.json(); } catch (_) { return response; }
            return new Response(JSON.stringify(legacySgfPayload(payload)), {
              status: response.status,
              headers: {'Content-Type': 'application/json; charset=utf-8'},
            });
          });
        }
      } catch (_) { /* 非标准 URL 时按原样请求 */ }
      return nativeFetch(input, init);
    };
  }

  // ---------------------------------------------------------------- local
  // 目录索引随页面加载（data/tournaments_index.js），按页切片即可；届次数据
  // 一律按需读取，本地模式没有整库内存快照。
  const local = {
    catalogPage(page, size) {
      const index = root.TOURNAMENTS_INDEX || [];
      const start = (page - 1) * size;
      return Promise.resolve({
        items: index.slice(start, start + size),
        page: {index: page, size, total: index.length,
               pages: Math.ceil(index.length / size), has_more: start + size < index.length},
      });
    },
  };

  // --------------------------------------------------------------- public
  function editionFromPayload(id, payload, roster) {
    return {
      tournament: payload.tournament || {},
      edition: payload.edition || {},
      champion: payload.champion || {},
      runner_up: payload.runner_up || {},
      third_place: payload.third_place || {},
      fourth_place: payload.fourth_place || {},
      podium_groups: payload.podium_groups || [],
      group_podium: payload.group_podium,
      team_competition: payload.team_competition || null,
      league_rankings: payload.league_rankings || [],
      counts: payload.counts || {},
      rounds: (payload.rounds || []).map(round => ({
        id: round.id,
        edition_id: round.edition_id,
        round_order: round.round_order,
        round_name: round.round_name,
        date_range: round.date_range,
        location: round.location,
        schedule_note: round.schedule_note,
        qualified_player_ids: round.qualified_player_ids,
        matches: round.matches || [],
      })),
      roster: roster || [],
      __source: 'public',
      __edition_id: id,
    };
  }

  async function fetchRoundMatches(editionId, roundId, controller) {
    const matches = [];
    let page = 1;
    for (;;) {
      const payload = await request('/editions/' + encodeURIComponent(editionId) +
        '/rounds/' + encodeURIComponent(roundId),
        {page, page_size: ROUND_PAGE}, {controller});
      matches.push(...(payload.items || []));
      const meta = payload.page || {};
      if (!meta.has_more) break;
      page += 1;
      if (page > 200) break;                         // 防御：避免异常数据无限翻页
    }
    return matches;
  }

  async function fetchRoster(editionId, controller, initial) {
    const roster = Array.isArray(initial?.roster) ? initial.roster.slice() : [];
    if (initial?.roster_page && !initial.roster_page.has_more) return roster;
    const batched = Boolean(initial?.roster_page);
    let page = batched ? initial.roster_page.index + 1 : 1;
    for (;;) {
      const payload = await request('/editions/' + encodeURIComponent(editionId),
        batched ? {part: 'roster_page', page} : {part: 'roster', page, page_size: ROSTER_PAGE}, {controller});
      roster.push(...(payload.roster || []));
      const meta = payload.roster_page || {};
      if (!meta.has_more) break;
      page += 1;
      if (page > 40) break;
    }
    return roster;
  }

  async function fetchEdition(id) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const payload = await request('/editions/' + encodeURIComponent(id),
      {part: 'bracket'}, {controller});
    if (!payload) return null;
    const [roster] = await Promise.all([
      fetchRoster(id, controller, payload),
      loadBracketMatches(id, payload, controller),
    ]).catch(error => {
      controller?.abort();
      throw error;
    });
    return editionFromPayload(id, payload, roster);
  }

  async function loadBracketMatches(id, payload, controller) {
    if (!payload.requires_round_fetch) return;
    const rounds = payload.rounds || [];
    if (payload.match_batch) {
      const byId = new Map(rounds.map(round => {
        round.matches = [];
        return [round.id, round];
      }));
      const fields = {
        black_player: 'black_player_id', white_player: 'white_player_id',
        participant_1: 'participant_1_id', participant_2: 'participant_2_id',
        winner: 'winner_id',
      };
      let batch = payload.match_batch;
      for (let page = 1; ; page++) {
        if (!Array.isArray(batch?.items) || batch.page?.index !== page) {
          throw new Error('赛事对局分页不完整，请重新加载。');
        }
        for (const match of batch.items) {
          for (const [field, ref] of Object.entries(fields)) {
            const playerId = match[ref];
            match[field] = playerId && Object.hasOwn(batch.players || {}, playerId)
              ? batch.players[playerId] : null;
          }
          byId.get(match.round_id)?.matches.push(match);
        }
        if (!batch.page.has_more) break;
        batch = await request('/editions/' + encodeURIComponent(id) + '/match-batch',
          {page: page + 1}, {controller});
      }
      return;
    }
    // Compatibility with an older API during a rolling update.
    const queue = rounds.slice();
    await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
      while (queue.length) {
        const round = queue.shift();
        round.matches = await fetchRoundMatches(id, round.id, controller);
      }
    }));
  }

  const remote = {
    async catalogPage(page, size, matrix = false, options) {
      const key = page + ':' + size + (matrix ? ':matrix' : '');
      if (state.catalogPages.has(key)) return state.catalogPages.get(key);
      const payload = await request('/catalog', {page, page_size: size, matrix: matrix ? 1 : undefined}, options);
      if (dataVersion(payload) === state.version) state.catalogPages.set(key, payload);
      return payload;
    },
    async catalogAllPages(size, onPage, matrix = false, options) {
      const first = await this.catalogPage(1, size, matrix, options);
      const seen = new Set();
      function append(payload, page) {
        if (matrix) {
          if (!Array.isArray(payload.items) || payload.page?.index !== page ||
              payload.data_version !== first.data_version || payload.page.total !== first.page.total) {
            throw new Error('生涯目录分页不一致');
          }
          for (const item of payload.items) {
            if (seen.has(item.id)) throw new Error('生涯目录重复');
            seen.add(item.id);
          }
        }
        if (onPage) onPage(payload.items || [], payload.page || {});
      }
      append(first, 1);
      const total = (first.page && first.page.pages) || 1;
      const concurrency = matrix ? 4 : 1;
      for (let page = 2; page <= total; page += concurrency) {
        const batch = await Promise.all(Array.from({length: Math.min(concurrency, total - page + 1)},
          (_, offset) => this.catalogPage(page + offset, size, matrix, options)));
        batch.forEach((payload, offset) => append(payload, page + offset));
      }
      if (matrix && seen.size !== first.page.total) throw new Error('生涯目录数量不一致');
      return first;
    },
    ensureEdition(id) {
      if (!id) return Promise.resolve(null);
      const cached = state.editions.get(id);
      if (cached) {
        state.editions.delete(id);                   // LRU：最近使用移到队尾
        state.editions.set(id, cached);
        return Promise.resolve(cached.data);
      }
      if (state.inflight.has(id)) return state.inflight.get(id);
      const task = fetchEdition(id).then(data => {
        state.inflight.delete(id);
        if (data) rememberEdition(id, data);
        return data;
      }, error => {
        state.inflight.delete(id);
        throw error;
      });
      state.inflight.set(id, task);
      return task;
    },
    annualYears(options) {
      return cachedQuery('annual:years', () => request('/annual/years', {}, options), options);
    },
    search(params, options) { return request('/matches', params, options); },
    searchCatalog(q, limit) { return this.catalogSearch(q, limit); },
    async catalogFeatured(opts) {
      const o = opts || {};
      const params = o.custom ? {custom: '1', ids: (o.ids || []).join(',')} : {};
      const key = 'featured:' + (params.custom ? params.ids : 'default');
      if (!o.fresh && state.catalogCache.has(key)) return state.catalogCache.get(key);
      const payload = await request('/catalog/featured', params, o);
      state.catalogCache.set(key, payload);
      return payload;
    },
    async catalogTournaments(params, options) {
      const p = {};
      for (const [k, v] of Object.entries(params || {})) {
        if (v === undefined || v === null || v === '' || (k !== 'q' && v === 'all')) continue;
        p[k] = v;
      }
      const key = 'tournaments:' + query(p);
      if (!(options && options.fresh) && state.catalogCache.has(key)) return state.catalogCache.get(key);
      const payload = await request('/catalog/tournaments', p, options);
      state.catalogCache.set(key, payload);
      return payload;
    },
    async tournamentEditions(tournamentId, params, options) {
      if (!tournamentId) return {tournament: null, items: [], total: 0};
      const p = {};
      for (const [k, v] of Object.entries(params || {})) {
        if (v === undefined || v === null || v === '' || v === 'all') continue;
        p[k] = v;
      }
      const key = 'ted:' + tournamentId + ':' + query(p);
      if (!(options && options.fresh) && state.catalogCache.has(key)) return state.catalogCache.get(key);
      const payload = await request('/catalog/tournaments/' + encodeURIComponent(tournamentId) + '/editions', p, options);
      state.catalogCache.set(key, payload);
      if (!p.year_from && !p.year_to && !p.form && (!p.sort || p.sort === 'desc')) {
        state.cachedTournamentEditions.set(tournamentId, payload);
      }
      return payload;
    },
    catalogSearch(q, limit, options) {
      const term = String(q || '').trim().slice(0, 60);
      if (!term) return Promise.resolve({items: [], editions: [], tournaments: []});
      const params = {q: term, limit: limit || 8};
      return cachedQuery('catalog:search:' + query(params),
        () => request('/catalog/search', params, options), options);
    },
    catalogOptions() {
      if (state.cachedOptions) return Promise.resolve(state.cachedOptions);
      if (!state.optionsPromise) {
        state.optionsPromise = request('/catalog/options', {}).then(payload => {
          state.cachedOptions = payload;
          return payload;
        }, error => {
          state.optionsPromise = null;
          throw error;
        });
      }
      return state.optionsPromise;
    },
    player(id, params, options) {
      return cachedQuery('player:' + id + query(params),
        () => request('/players/' + encodeURIComponent(id), params, options), options);
    },
    playerSummary(id, options) {
      return cachedQuery('summary:' + id,
        () => request('/players/' + encodeURIComponent(id) + '/summary', {}, options), options);
    },
    playerGames(id, filters, options) {
      return cachedQuery('games:' + id + query(filters),
        () => request('/players/' + encodeURIComponent(id) + '/games', filters, options), options);
    },
    searchPlayers(term, limit, options) {
      return request('/players', {q: term, page_size: limit || 20}, options);
    },
    headToHead(params) { return request('/head-to-head', params); },
    playerCompare(params, options) { return request('/player-compare', params, options); },
    opponents(params, options) {
      return cachedQuery('opp:' + query(params),
        () => request('/head-to-head/opponents', params, options), options);
    },
    ratingArchive(params, options) {
      return cachedQuery('rating:' + query(params),
        () => request('/ratings/player-archive', params, options), options);
    },
    monthlyRanking(params) { return request('/ratings/monthly', params); },
    sgf(matchId, format) {
      return request('/sgf/' + encodeURIComponent(matchId), {format: format || 'meta'});
    },
    leaderboards() { return request('/leaderboards', {}); },
    version() { return request('/version', {}); },
    stats() { return request('/version', {}).then(payload => payload.records || null); },
  };

  async function requestPageData(path, params, options) {
    const url = (path.startsWith('/api/') ? path : LOCAL_PAGE_API + path) + query(params);
    const init = {headers: {Accept: 'application/json'}, cache: 'no-store'};
    if (options?.signal || options?.controller) init.signal = options.signal || options.controller.signal;
    let response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      throw new Error('无法连接资料服务，请稍后重试。');
    }
    let payload = null;
    try { payload = await response.json(); } catch (_) { payload = null; }
    if (!response.ok) {
      const message = payload && payload.error ? payload.error : 'HTTP ' + response.status;
      const failure = new Error(message);
      failure.status = response.status;
      failure.code = payload?.code;
      throw failure;
    }
    noteVersion(payload);
    return payload;
  }

  const localLazy = {
    catalogPage(page, size) {
      return local.catalogPage(page, size);
    },
    bootstrap({compact = false} = {}) {
      const slot = compact ? 'compactBootstrapPromise' : 'bootstrapPromise';
      if (!state[slot]) {
        state[slot] = requestPageData('/bootstrap', compact ? {compact: '1'} : {}).catch(error => {
          state[slot] = null;
          throw error;
        });
      }
      return state[slot];
    },
    ensureEdition(id) {
      if (!id) return Promise.resolve(null);
      const cached = state.editions.get(id);
      if (cached) {
        state.editions.delete(id);
        state.editions.set(id, cached);
        if (root.ALL_TOURNAMENTS_DATA) root.ALL_TOURNAMENTS_DATA[id] = cached.data;
        return Promise.resolve(cached.data);
      }
      if (root.ALL_TOURNAMENTS_DATA && root.ALL_TOURNAMENTS_DATA[id]) {
        const existing = root.ALL_TOURNAMENTS_DATA[id];
        rememberEdition(id, existing);
        return Promise.resolve(existing);
      }
      if (state.inflight.has(id)) return state.inflight.get(id);
      const task = requestPageData('/editions/' + encodeURIComponent(id), {}).then(data => {
        state.inflight.delete(id);
        if (data) rememberEdition(id, data);
        return data;
      }, error => {
        state.inflight.delete(id);
        throw error;
      });
      state.inflight.set(id, task);
      return task;
    },
    annualYears(options) {
      return cachedQuery('annual:years', () => requestPageData('/annual/years', {}, options), options);
    },
    search(params, options) { return requestPageData('/matches', params, options); },
    searchCatalog(q, limit) { return this.catalogSearch(q, limit); },
    async catalogFeatured(opts) {
      const o = opts || {};
      const params = o.custom ? {custom: '1', ids: (o.ids || []).join(',')} : {};
      const key = 'featured:' + (params.custom ? params.ids : 'default');
      if (!o.fresh && state.catalogCache.has(key)) return state.catalogCache.get(key);
      const payload = await requestPageData('/catalog/featured', params, o);
      state.catalogCache.set(key, payload);
      return payload;
    },
    async catalogTournaments(params, options) {
      const p = {};
      for (const [k, v] of Object.entries(params || {})) {
        if (v === undefined || v === null || v === '' || (k !== 'q' && v === 'all')) continue;
        p[k] = v;
      }
      const key = 'tournaments:' + query(p);
      if (!(options && options.fresh) && state.catalogCache.has(key)) return state.catalogCache.get(key);
      const payload = await requestPageData('/catalog/tournaments', p, options);
      state.catalogCache.set(key, payload);
      return payload;
    },
    async tournamentEditions(tournamentId, params, options) {
      if (!tournamentId) return {tournament: null, items: [], total: 0};
      const p = {};
      for (const [k, v] of Object.entries(params || {})) {
        if (v === undefined || v === null || v === '' || v === 'all') continue;
        p[k] = v;
      }
      const key = 'ted:' + tournamentId + ':' + query(p);
      if (!(options && options.fresh) && state.catalogCache.has(key)) return state.catalogCache.get(key);
      const payload = await requestPageData('/catalog/tournaments/' + encodeURIComponent(tournamentId) + '/editions', p, options);
      state.catalogCache.set(key, payload);
      if (!p.year_from && !p.year_to && !p.form && (!p.sort || p.sort === 'desc')) {
        state.cachedTournamentEditions.set(tournamentId, payload);
      }
      return payload;
    },
    catalogSearch(q, limit, options) {
      const term = String(q || '').trim().slice(0, 60);
      if (!term) return Promise.resolve({items: [], editions: [], tournaments: []});
      return requestPageData('/catalog/search', {q: term, limit: limit || 8}, options);
    },
    catalogOptions() {
      if (state.cachedOptions) return Promise.resolve(state.cachedOptions);
      if (!state.optionsPromise) {
        state.optionsPromise = requestPageData('/catalog/options', {}).then(payload => {
          state.cachedOptions = payload;
          return payload;
        }, error => {
          state.optionsPromise = null;
          throw error;
        });
      }
      return state.optionsPromise;
    },
    playerCareer(id, includeCatalog) { return requestPageData('/player-career', {id, catalog: includeCatalog ? '1' : undefined}); },
    player(id, params, options) {
      return cachedQuery('player:' + id, () => requestPageData('/player-profile', {id}, options), options);
    },
    playerSummary(id, options) {
      return cachedQuery('summary:' + id, () => requestPageData('/player-summary', {id}, options), options);
    },
    playerGames(id, filters, options) {
      return cachedQuery('games:' + id + query(filters),
        () => requestPageData('/player-games', {id, ...filters}, options), options);
    },
    opponents(params, options) {
      return cachedQuery('opp:' + query(params),
        () => requestPageData('/api/head-to-head/opponents', params, options), options);
    },
    ratingArchive(params, options) {
      return cachedQuery('rating:' + query(params),
        () => requestPageData('/api/ratings/player-archive', params, options), options);
    },
    searchPlayers(q, limit, options) { return requestPageData('/api/head-to-head/players', {q, limit}, options); },
    playerCompare(params, options) { return requestPageData('/api/player-compare', params, options); },
    version() {
      return this.bootstrap({compact: true}).then(payload => ({
        data_version: payload.data_version || 'local',
        source: 'local',
        records: payload.stats || null,
      }));
    },
    stats() { return this.bootstrap({compact: true}).then(payload => payload.stats || null); },
  };

  const backend = MODE === 'public' ? remote : localLazy;

  root.GoStatsDataClient = {
    mode: MODE,
    isPublic: PUBLIC,
    isLazy: true,
    get currentVersion() { return state.version; },
    cacheStats() {
      return {editions: state.editions.size, bytes: state.editionBytes,
              catalogPages: state.catalogPages.size};
    },
    rememberEdition,
    invalidateEdition,
    invalidateAllEditions,
    invalidateCatalog,
    bootstrap: options => backend.bootstrap ? backend.bootstrap(options) : Promise.resolve(null),
    playerCareer: (id, includeCatalog) => backend.playerCareer ? backend.playerCareer(id, includeCatalog) : Promise.resolve(null),
    edition: id => backend.edition ? backend.edition(id) : backend.ensureEdition(id),
    ensureEdition: id => backend.ensureEdition ? backend.ensureEdition(id) : backend.edition(id),
    catalogPage: (page, size) => backend.catalogPage(page, size),
    catalogAllPages: (size, onPage, matrix = false, options) => backend.catalogAllPages
      ? backend.catalogAllPages(size, onPage, matrix, options) : Promise.resolve(),
    catalogFeatured: opts => backend.catalogFeatured(opts),
    catalogTournaments: (params, options) => backend.catalogTournaments(params, options),
    tournamentEditions: (tid, params, options) => backend.tournamentEditions(tid, params, options),
    catalogSearch: (q, limit, options) => backend.catalogSearch(q, limit, options),
    catalogOptions: () => backend.catalogOptions(),
    getCachedTournamentEditions: tid => (state.cachedTournamentEditions.get(tid) || {}).items || null,
    getCachedOptions: () => (state.cachedOptions || {}).tournaments || null,
    annualYears: options => backend.annualYears(options),
    search: (params, options) => backend.search(params, options),
    searchCatalog: (q, limit) => backend.searchCatalog(q, limit),
    player: (id, params, options) => backend.player(id, params, options),
    playerSummary: (id, options) => backend.playerSummary ? backend.playerSummary(id, options) : Promise.resolve(null),
    playerGames: (id, filters, options) => backend.playerGames(id, filters, options),
    opponents: (params, options) => backend.opponents ? backend.opponents(params, options) : Promise.resolve({items: []}),
    searchPlayers: (term, limit, options) => backend.searchPlayers(term, limit, options),
    searchComparePlayers(term, limit, options) {
      const params = {q: term, limit};
      return PUBLIC ? request('/head-to-head/players', params, options)
        : requestPageData('/api/head-to-head/players', params, options);
    },
    async searchComparePlayerTerms(terms, limit, options) {
      const chunks = [];
      let chunk = [];
      for (const term of new Set(terms)) {
        if (chunk.length >= 32 || JSON.stringify([...chunk, term]).length > 1000) {
          chunks.push(chunk);
          chunk = [];
        }
        chunk.push(term);
      }
      if (chunk.length) chunks.push(chunk);
      const batches = await Promise.all(chunks.map(async queries => {
        const params = {terms: JSON.stringify(queries), limit};
        try {
          const payload = PUBLIC ? await request('/head-to-head/players/batch', params, options)
            : await requestPageData('/api/head-to-head/players/batch', params, options);
          const byQuery = new Map((payload?.results || []).map(result => [result.query, result]));
          return queries.map(term => byQuery.has(term)
            ? {status: 'fulfilled', value: byQuery.get(term)}
            : {status: 'rejected', reason: new Error('棋手查询缺少结果。')});
        } catch (error) {
          if (error.status === 404 || error.status === 405) {
            return Promise.allSettled(queries.map(term => this.searchComparePlayers(term, limit, options)));
          }
          return queries.map(() => ({status: 'rejected', reason: error}));
        }
      }));
      const settled = batches.flat();
      const results = new Map(chunks.flat().map((term, index) => [term, settled[index]]));
      return terms.map(term => results.get(term));
    },
    headToHead: params => backend.headToHead(params),
    playerCompare: (params, options) => backend.playerCompare(params, options),
    ratingArchive: (params, options) => backend.ratingArchive(params, options),
    prefetchPlayer(id) {
      if (!id) return;
      Promise.resolve(this.player(id, {page_size: 1})).catch(() => {});
      Promise.resolve(this.playerSummary(id)).catch(() => {});
    },
    monthlyRanking: params => backend.monthlyRanking(params),
    sgf: (matchId, format) => backend.sgf(matchId, format),
    leaderboards: () => backend.leaderboards(),
    version: () => backend.version(),
    stats: () => backend.stats(),
  };
})(window);
