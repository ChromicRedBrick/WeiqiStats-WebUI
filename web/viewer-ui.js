/* Shared native controls for synchronous and deferred pages. */
(function (root) {
  'use strict';

  const escape = value => String(value).replace(/[&<>"']/g, char =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));

  function pageState({page, pageSize, total, pages}) {
    const pageCount = Number(pages ?? Math.ceil(total / pageSize));
    const last = Number.isFinite(pageCount) ? Math.max(1, Math.trunc(pageCount)) : 1;
    const current = Math.min(last, Math.max(1, Math.trunc(page) || 1));
    return {page: current, pages: last, previous: current > 1, next: current < last};
  }

  function updatePager({prev, next, info, size, fallback}, options) {
    const {page, pages, previous, next: hasNext} = pageState(options);
    const onPageChange = options.onPageChange;
    const focused = prev?.ownerDocument.activeElement ?? next?.ownerDocument.activeElement;
    if (prev) {
      prev.disabled = !previous;
      if (onPageChange) prev.onclick = () => { if (previous) onPageChange(page - 1); };
    }
    if (next) {
      next.disabled = !hasNext;
      if (onPageChange) next.onclick = () => { if (hasNext) onPageChange(page + 1); };
    }
    if (info) info.textContent = options.labels?.info?.(page, pages, options.total) ?? `第 ${page} / ${pages} 页`;
    if (size && options.onPageSizeChange) {
      size.onchange = () => options.onPageSizeChange(Number(size.value));
    }
    if (options.preserveFocus !== false && (focused === prev || focused === next) && focused?.disabled) {
      (fallback || [prev, next].find(button => button && !button.disabled))?.focus({preventScroll: true});
    }
    return {page, pages};
  }

  function renderPager(container, options) {
    const {page, pages, previous, next} = pageState(options);
    const {mode = 'compact', labels = {}, ids = {}, pageSizes, pageSize, total} = options;
    const classes = options.classes || {};
    const active = container.ownerDocument.activeElement;
    const focusKey = options.preserveFocus !== false && container.contains(active)
      ? active.dataset.pagerControl : options.focusKey;
    if (options.hideSingle && pages === 1) {
      container.hidden = true;
      container.replaceChildren();
      return;
    }
    container.hidden = false;
    const id = key => ids[key] ? ` id="${escape(ids[key])}"` : '';
    const button = (key, target, text, disabled = false, current = false) =>
      `<button type="button"${id(key)} class="${escape(classes.button || 'btn')}${current ? ' is-current' : ''}" data-pager-control="${key}" data-page="${target}"${disabled ? ' disabled' : ''}${current ? ' aria-current="page"' : ''}>${escape(text)}</button>`;
    const jump = `<input type="number"${id('jump')} data-pager-control="jump" inputmode="numeric" enterkeyhint="go" min="1" max="${pages}" value="${page}" aria-label="${escape(labels.jump || '跳转到指定页')}">`;
    const select = pageSizes?.length
      ? `<label class="${escape(classes.size || '')}">每页 <select${id('size')} data-pager-control="size" aria-label="${escape(labels.size || '每页条数')}">${pageSizes.map(size => `<option value="${size}"${size === pageSize ? ' selected' : ''}>${size}</option>`).join('')}</select>${escape(labels.sizeSuffix || '')}</label>` : '';
    const prev = button('prev', page - 1, labels.prev || '上一页', !previous);
    const following = button('next', page + 1, labels.next || '下一页', !next);
    const infoText = labels.info?.(page, pages, total) ?? `第 ${page} / ${pages} 页`;
    const info = `<span${id('info')} class="${escape(classes.info || '')}" role="status">${escape(infoText)}</span>`;

    if (mode === 'numbered') {
      const window = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pages])];
      const numbers = window.filter(number => number >= 1 && number <= pages);
      const links = numbers.map((number, index) =>
        (index && number - numbers[index - 1] > 1 ? `<span class="${escape(classes.ellipsis || '')}" aria-hidden="true">…</span>` : '')
        + button(`page-${number}`, number, number, false, number === page)).join('');
      container.innerHTML = button('first', 1, labels.first || '首页', !previous) + prev + links + following
        + button('last', pages, labels.last || '末页', !next)
        + `<label class="${escape(classes.jump || '')}">跳至 ${jump} / ${pages} 页</label>`;
    } else if (mode === 'jump') {
      container.innerHTML = select + prev
        + `<form class="${escape(classes.jump || '')}"><label>第 ${jump} / ${pages} 页</label></form>`
        + following + (labels.info ? info : '');
    } else {
      container.innerHTML = prev + info + following + select;
    }
    const jumpInput = container.querySelector('[data-pager-control="jump"]');
    const jumpTo = () => {
      if (!Number.isInteger(jumpInput.valueAsNumber)) {
        jumpInput.value = page;
        return;
      }
      const target = pageState({page: jumpInput.value, pages}).page;
      jumpInput.value = target;
      if (target !== page) options.onPageChange(target);
    };
    const form = jumpInput?.form;
    if (form) {
      form.noValidate = true;
      form.onsubmit = event => { event.preventDefault(); jumpTo(); };
      jumpInput.onblur = () => { jumpInput.value = page; };
    } else if (jumpInput) {
      jumpInput.onchange = jumpTo;
    }
    const pageSelect = container.querySelector('[data-pager-control="size"]');
    if (pageSelect && options.onPageSizeChange) {
      pageSelect.onchange = () => options.onPageSizeChange(Number(pageSelect.value));
    }
    container.querySelectorAll('button[data-page]').forEach(control => {
      control.onclick = () => options.onPageChange(Number(control.dataset.page));
    });
    if (focusKey) {
      const controls = [...container.querySelectorAll('[data-pager-control]')];
      const focus = controls.find(control => control.dataset.pagerControl === focusKey && !control.disabled)
        || jumpInput || controls.find(control => !control.disabled);
      focus?.focus({preventScroll: true});
    }
  }

  function normalizedPlayerName(value) {
    return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function uniqueExactPlayerName(term, candidates) {
    const query = normalizedPlayerName(term);
    if (!query) return null;
    const names = item => [
      item.name_zh, item.name_native, item.name_romanized, item.romanized,
      item.matched_alias, ...(Array.isArray(item.aliases) ? item.aliases : []),
    ];
    const matches = new Map();
    for (const item of candidates) {
      const pinyin = root.GoViewerModel?.pinyinQueryKey(query);
      if (item?.id && (names(item).some(name => normalizedPlayerName(name) === query)
          || (pinyin && item.name_pinyin === pinyin))) {
        matches.set(item.id, item);
      }
    }
    return matches.size === 1 ? matches.values().next().value : null;
  }

  function isSearchShortcut(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat
        || event.altKey || event.ctrlKey || event.metaKey || (event.key !== '/' && event.key !== '／')) return false;
    const selector = 'input, textarea, select, [contenteditable], [role="textbox"], dialog[open], [aria-modal="true"]';
    if ([event.target, root.document.activeElement].some(node => node?.closest?.(selector))) return false;
    return !Array.from(root.document.querySelectorAll('dialog[open], [aria-modal="true"]'))
      .some(dialog => dialog.getClientRects().length
        && root.getComputedStyle(dialog).visibility !== 'hidden');
  }

  let listSerial = 0;
  function combobox(input, list, options) {
    const {
      extractQuery = control => control.value.trim(),
      fetchItems, renderOption, onSelect, pinnedActions = [],
      activeClass, messageClass, emptyMessage = '没有匹配的棋手。',
      openOnFocus = false, searchEmpty = false, initialActive = false, delay = 180,
      exactPlayerLimit = 0,
    } = options;
    const listeners = new AbortController();
    const eventOptions = {signal: listeners.signal};
    const status = input.ownerDocument.createElement('div');
    status.className = 'ui-combobox-status';
    status.setAttribute('role', 'status');
    list.after(status);
    list.id ||= (input.id || `ui-combobox-${++listSerial}`) + '-options';
    list.setAttribute('role', 'listbox');
    list.setAttribute('data-ui-combobox', '');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);

    let request;
    let timer;
    let composing = false;
    let pointerChoosing = false;
    let items = [];
    let active = -1;
    let queryInFlight = '';
    let queryRendered = null;
    let submitWhenReady = false;

    function announce(message, visible = false) {
      status.className = visible && messageClass ? messageClass : 'ui-combobox-status';
      status.textContent = message;
    }

    function hide() {
      clearTimeout(timer);
      request?.abort();
      request = null;
      queryInFlight = '';
      queryRendered = null;
      submitWhenReady = false;
      pointerChoosing = false;
      items = [];
      active = -1;
      list.hidden = true;
      list.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      announce('');
    }

    function highlight(index, scroll = true) {
      const previous = list.children[active];
      previous?.setAttribute('aria-selected', 'false');
      if (previous && activeClass) previous.classList.remove(activeClass);
      active = index;
      const item = list.children[index];
      if (!item) {
        input.removeAttribute('aria-activedescendant');
        return;
      }
      item.setAttribute('aria-selected', 'true');
      if (activeClass) item.classList.add(activeClass);
      input.setAttribute('aria-activedescendant', item.id);
      if (scroll) item.scrollIntoView({block: 'nearest'});
    }

    function search() {
      hide();
      if (composing || input.disabled) return;
      const term = extractQuery(input);
      if (!term && !searchEmpty) return;
      const task = new AbortController();
      request = task;
      queryInFlight = term;
      timer = setTimeout(async () => {
        try {
          const result = await fetchItems(term, task.signal);
          if (task.signal.aborted || extractQuery(input) !== term) return;
          request = null;
          queryRendered = term;
          items = [...pinnedActions, ...result];
          list.innerHTML = items.map((item, index) => renderOption(item, {index})).join('');
          Array.from(list.children).forEach((node, index) => {
            node.id ||= `${list.id}-${index}`;
            node.dataset.uiOption = index;
            node.tabIndex = -1;
            node.setAttribute('role', 'option');
            node.setAttribute('aria-selected', 'false');
          });
          list.hidden = !items.length;
          input.setAttribute('aria-expanded', String(!list.hidden));
          if (items.length && initialActive) highlight(pinnedActions.length < items.length ? pinnedActions.length : 0, false);
          announce(result.length ? `找到 ${result.length} 位棋手。` : emptyMessage, !result.length);
          if (submitWhenReady) {
            submitWhenReady = false;
            chooseExact(term);
          }
        } catch (error) {
          if (!task.signal.aborted) {
            request = null;
            submitWhenReady = false;
            announce(options.errorMessage?.(error) || '搜索失败，请稍后重试。', true);
          }
        }
      }, delay);
    }

    function choose(index) {
      const item = items[index];
      if (item && onSelect(item) !== false) hide();
    }

    function chooseExact(term) {
      const candidates = items.slice(pinnedActions.length);
      // A full page can hide another exact match beyond the returned candidates.
      if (!exactPlayerLimit || candidates.length >= exactPlayerLimit) return;
      const exact = uniqueExactPlayerName(term, candidates);
      if (exact) choose(items.indexOf(exact));
    }

    input.addEventListener('compositionstart', () => {
      composing = true;
      hide();
    }, eventOptions);
    input.addEventListener('compositionend', () => {
      composing = false;
      options.onInput?.();
      search();
    }, eventOptions);
    input.addEventListener('input', event => {
      if (event.isComposing || composing) return;
      options.onInput?.();
      search();
    }, eventOptions);
    input.addEventListener('focus', () => { if (openOnFocus) search(); }, eventOptions);
    input.addEventListener('blur', event => {
      if (!pointerChoosing && !list.contains(event.relatedTarget)) hide();
    }, eventOptions);
    input.addEventListener('keydown', event => {
      if (event.isComposing || composing || event.keyCode === 229) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        submitWhenReady = false;
        if (!items.length) {
          if (openOnFocus && list.hidden && !request) search();
          return;
        }
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? (active + 1) % items.length
          : active <= 0 ? items.length - 1 : active - 1;
        highlight(next);
      } else if (event.key === 'Enter' && (active >= 0 || exactPlayerLimit)) {
        if (active >= 0) {
          event.preventDefault();
          choose(active);
        } else {
          const term = extractQuery(input);
          if (!term) return;
          event.preventDefault();
          if (queryRendered === term) chooseExact(term);
          else {
            if (!request || queryInFlight !== term) search();
            if (request) submitWhenReady = true;
          }
        }
      } else if (event.key === 'Escape' && (!list.hidden || request || options.onEscape)) {
        event.preventDefault();
        event.stopPropagation();
        hide();
        options.onEscape?.();
      } else if (event.key === 'Tab') {
        hide();
      }
    }, eventOptions);
    list.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.target.closest('[data-ui-option]')) return;
      pointerChoosing = true;
      if (event.pointerType === 'mouse') event.preventDefault();
    }, eventOptions);
    list.addEventListener('pointerup', () => {
      pointerChoosing = false;
      if (input.ownerDocument.activeElement !== input) setTimeout(() => {
        if (!list.contains(input.ownerDocument.activeElement)) hide();
      }, 0);
    }, eventOptions);
    list.addEventListener('pointercancel', () => {
      pointerChoosing = false;
      if (input.ownerDocument.activeElement !== input) hide();
    }, eventOptions);
    list.addEventListener('click', event => {
      const node = event.target.closest('[data-ui-option]');
      if (!node || (node.matches('a[href]') && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey))) return;
      event.preventDefault();
      choose(Number(node.dataset.uiOption));
    }, eventOptions);
    function destroy() {
      listeners.abort();
      hide();
      status.remove();
    }
    if (options.signal?.aborted) destroy();
    else options.signal?.addEventListener('abort', destroy, {once: true, signal: listeners.signal});
    hide();
    return {hide, search, destroy};
  }

  const assetVersion = root.document?.currentScript?.src
    ? new URL(root.document.currentScript.src).searchParams.get('v') : null;

  function assetUrl(path) {
    const url = new URL(path, root.document.baseURI);
    if (assetVersion && url.origin === root.location.origin) url.searchParams.set('v', assetVersion);
    return url.href;
  }

  // Start dependency downloads together. Execute in order, stopping on failure
  // so a retry cannot leave a dependent module bound to a missing global.
  const scripts = new Map();
  async function loadScripts(paths) {
    const urls = paths.map(assetUrl);
    const hints = urls.slice(1).filter(url => !scripts.has(url)).map(href => {
      const link = Object.assign(document.createElement('link'), {rel: 'preload', as: 'script', href});
      document.head.append(link);
      return link;
    });
    try {
      for (const src of urls) {
        if (!scripts.has(src)) {
          scripts.set(src, new Promise((resolve, reject) => {
            const node = document.createElement('script');
            node.src = src;
            node.onload = () => resolve();
            node.onerror = () => {
              scripts.delete(src);
              node.remove();
              reject(new Error(src));
            };
            document.head.append(node);
          }));
        }
        await scripts.get(src);
      }
    } finally {
      hints.forEach(link => link.remove());
    }
  }

  function tabs(container, {onActivate, manual = false}) {
    const buttons = () => [...container.querySelectorAll('[role="tab"]')].filter(tab => !tab.disabled && !tab.hidden);
    function set(selected, {focus = false} = {}) {
      for (const tab of buttons()) {
        const active = tab === selected;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
      if (focus) selected?.focus({preventScroll: true});
    }
    container.addEventListener('click', event => {
      const tab = event.target.closest('[role="tab"]');
      if (buttons().includes(tab)) onActivate(tab);
    });
    container.addEventListener('keydown', event => {
      const list = buttons();
      const current = list.indexOf(event.target);
      if (event.defaultPrevented || current < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? -1 : 1;
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1
        : (current + delta + list.length) % list.length;
      const tab = list[index];
      tab.focus({preventScroll: true});
      if (manual) {
        for (const button of list) button.tabIndex = button === tab ? 0 : -1;
      } else if (tab !== event.target) onActivate(tab);
    });
    if (manual) container.addEventListener('focusout', event => {
      if (!container.contains(event.relatedTarget)) set(buttons().find(tab => tab.getAttribute('aria-selected') === 'true'));
    });
    return {set};
  }

  function dialog(element, options = {}) {
    let trigger;
    let pending = false;
    function open(from = element.ownerDocument.activeElement) {
      if (element.open) return;
      trigger = from;
      element.showModal();
    }
    async function requestClose(value = '') {
      if (!element.open || pending) return;
      pending = true;
      try {
        if (options.beforeClose && await options.beforeClose() === false) return;
        element.close(value);
      } finally {
        pending = false;
      }
    }
    element.addEventListener('cancel', event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      requestClose();
    });
    element.addEventListener('click', event => {
      if (event.target.closest('[data-ui-dialog-close]') || (options.backdrop && event.target === element)) {
        event.preventDefault();
        requestClose();
      }
    });
    element.addEventListener('close', () => {
      options.onClose?.();
      if (element.open || !trigger) return;
      const target = trigger.isConnected && !trigger.disabled && trigger.getClientRects().length
        ? trigger : options.fallback?.();
      trigger = null;
      target?.focus({preventScroll: true});
    });
    return {open, requestClose};
  }

  // These pages share presentation, but only the tournament table uses local actions.
  function stone(color) {
    if (color !== 'black' && color !== 'white') return '';
    return `<span class="table-flag" data-stone="${color}">${color === 'black' ? '黑' : '白'}</span>`;
  }

  function matchPlayers(match, players, colors, {links = false, winner = root.GoViewerModel.winnerId(match), teams} = {}) {
    const model = root.GoViewerModel;
    const outcomes = model.matchPlayerOutcomes(players, winner);
    return players.map((player, i) => {
      let content = `<span class="table-muted">${links ? '—' : '待定'}</span>`;
      if (player?.id) {
        const tone = outcomes[i] ? ' is-' + outcomes[i] : '';
        const flag = root.GoViewerFlags?.html(player, match, {hydratedList: true}) || '';
        const name = flag + `<span>${model.escape(player.name_zh || player.id)}${model.matchRankHtml(match, player, 'games')}</span>`;
        content = player.event_only
          ? `<span class="table-player${tone}">${name}</span>`
          : links
          ? `<a class="annual-player-link${tone}" href="player.html?id=${encodeURIComponent(player.id)}">${name}</a>`
          : `<button type="button" class="table-player${tone}" data-table-player="${model.escape(player.id)}">${name}</button>`;
      }
      const team = teams?.[player?.id];
      const affiliation = team?.name_zh ? `<span class="match-team" data-team-id="${escape(team.id)}">${escape(model.regionDisplayText(team.name_zh))}</span>` : '';
      return `<td role="cell" class="match-player-${i ? 'second' : 'first'}" data-label="棋手${i ? '二' : '一'}">${content}${stone(colors[i])}${affiliation}</td>`;
    }).join('');
  }

  function matchHref(editionId, matchId) {
    return `tournaments.html?ed=${encodeURIComponent(editionId || '')}&amp;match=${encodeURIComponent(matchId || '')}`;
  }

  function matchActions(match, editionId, {links = false} = {}) {
    const hasSgf = match.has_sgf || match.sgf?.present;
    let locate, sgf;
    if (links) {
      const href = matchHref(editionId, match.id);
      locate = `<a class="btn btn-sm" href="${href}" title="查看该局所属赛事">赛事</a>`;
      sgf = `<a class="btn btn-sm" href="${href}&amp;tab=sgf" data-sgf-link="1">棋谱</a>`;
    } else {
      const id = escape(match.id), edition = escape(editionId);
      locate = `<button class="btn table-locate" type="button" data-locate-match="${id}" data-locate-edition="${edition}" title="在对阵图中查看该局">对阵图</button>`;
      sgf = `<button class="btn table-sgf" type="button" data-sgf-match="${id}" data-sgf-edition="${edition}">棋谱</button>`;
    }
    return `<td role="cell" class="table-actions" data-label="操作">${locate} ${hasSgf ? sgf : ''}</td>`;
  }

  root.GoViewerUI = {
    mobile: root.matchMedia?.('(max-width: 760px)'),
    match: {players: matchPlayers, actions: matchActions, href: matchHref},
    pager: {state: pageState, update: updatePager, render: renderPager},
    combobox, tabs, dialog, assetUrl, loadScripts, uniqueExactPlayerName, isSearchShortcut,
  };
})(typeof window === 'undefined' ? globalThis : window);
