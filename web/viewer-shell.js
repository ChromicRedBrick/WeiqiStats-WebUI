/* 阶段 E：命令菜单、可调整赛事目录侧栏、快捷键登记与轻量过渡。
   命令菜单只是既有可见入口的补充；所有数据修改仍走原有编辑、校验与确认流程。 */
(function () {
  const M = window.GoViewerModel;
  if (!M) return;
  const E = M.escape;
  const indexList = window.TOURNAMENTS_INDEX || [];
  const allData = window.ALL_TOURNAMENTS_DATA || {};
  const playerDirectory = window.PLAYERS_DATA || [];
  const aliases = {ids: window.PLAYER_ID_ALIASES || {}, names: window.PLAYER_NAME_ALIASES || {}};
  const flags = window.GoViewerFlags || {html: () => '', info: () => ({name: ''})};
  const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '');
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K';
  const SIDEBAR_KEY = 'go_sidebar_width_v1';
  const SIDEBAR_COLLAPSED_KEY = 'go_sidebar_collapsed_v1';
  const SIDEBAR_MIN = 13;
  const SIDEBAR_MAX = 26;

  const root = document.documentElement;
  const remSize = () => parseFloat(getComputedStyle(root).fontSize) || 16;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const normalize = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();
  const text = value => E(value ?? '');

  function svg(name) {
    const names = {"person": "user", "review": "square-check", "history": "history", "trophy": "trophy", "users": "users", "table": "table-2", "bracket": "brackets", "sun": "sun", "moon": "moon", "monitor": "monitor", "download": "download", "play": "circle-play", "calendar": "calendar-days", "edit": "pencil", "eye": "eye", "sidebar": "panel-left", "palette": "palette", "arrow": "arrow-right"};
    return window.GoViewerIcons.svg(names[name] || names.arrow);
  }

  /* ---------------------------------------------------------
     快捷键登记：统一解析、冲突提示与输入/弹窗边界。
     说明：命令菜单需要可在搜索框中打开，因此 mod+k 被登记为全局快捷键；
     其他快捷键若只在棋盘内生效，应自行跳过 input/textarea。
     --------------------------------------------------------- */
  const shortcuts = new Map();
  function comboOf(event) {
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('mod');
    if (event.altKey) parts.push('alt');
    if (event.shiftKey) parts.push('shift');
    parts.push(String(event.key || '').toLowerCase());
    return parts.join('+');
  }
  function registerShortcut(combo, handler, options = {}) {
    const key = String(combo).toLowerCase();
    if (shortcuts.has(key)) {
      console.warn(`快捷键 ${key} 已登记，后登记的处理器不会覆盖前一个。`);
      return false;
    }
    shortcuts.set(key, {handler, description: options.description || '', dialogId: options.dialogId || ''});
    return true;
  }
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    const entry = shortcuts.get(comboOf(event));
    if (!entry) return;
    const openDialogs = [...document.querySelectorAll('dialog[open]')];
    // 命令菜单可在自身打开时重复聚焦；其他模态弹窗/遮罩内不抢占快捷键。
    if (openDialogs.some(dialog => dialog.id !== entry.dialogId) || document.querySelector('.modal-overlay.open')) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) entry.handler(event);
  }, true);

  window.GoViewerShortcuts = {
    register: registerShortcut,
    list: () => [...shortcuts.entries()].map(([combo, entry]) => ({combo, description: entry.description}))
  };

  /* ---------------------------------------------------------
     可调整侧栏：桌面拖动 / 键盘调整 / 双击复位；只改变侧栏宽度，
     不覆盖棋盘，也不改变棋盘交叉点的命中坐标。
     --------------------------------------------------------- */
  function initSidebar() {
    const aside = document.querySelector('.app-sidebar');
    const handle = document.getElementById('sidebarResizer');
    if (!aside || !handle) return;

    const collapseBtn = document.getElementById('btnCollapseSidebar');
    const expandBtn = document.getElementById('btnExpandSidebar');
    const mobileMedia = window.GoViewerUI.mobile;
    const toggleShortcutLabel = isMac ? '⌘B' : 'Ctrl+B';
    const toggleKeyAttr = isMac ? 'Meta+B' : 'Control+B';
    if (collapseBtn) {
      collapseBtn.title = `收起赛事目录 (${toggleShortcutLabel})`;
      collapseBtn.setAttribute('aria-keyshortcuts', toggleKeyAttr);
    }
    if (expandBtn) {
      expandBtn.title = `展开赛事目录 (${toggleShortcutLabel})`;
      expandBtn.setAttribute('aria-keyshortcuts', toggleKeyAttr);
    }

    let collapsed = document.body.classList.contains('sidebar-collapsed');
    try {
      if (!collapsed && localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') collapsed = true;
    } catch (_) {}

    function syncCollapseUi() {
      document.body.classList.toggle('sidebar-collapsed', collapsed);
      collapseBtn?.setAttribute('aria-expanded', String(!collapsed));
      expandBtn?.setAttribute('aria-expanded', String(!collapsed));
    }

    let notifyTimer = 0;
    let notifyRaf = 0;
    let onTransitionEnd = null;
    function cancelPendingNotify() {
      if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = 0; }
      if (notifyRaf) { cancelAnimationFrame(notifyRaf); notifyRaf = 0; }
      if (onTransitionEnd) {
        aside.removeEventListener('transitionend', onTransitionEnd);
        onTransitionEnd = null;
      }
    }

    function notifySidebarToggled() {
      cancelPendingNotify();
      if (mobileMedia.matches) return;
      const fire = () => {
        cancelPendingNotify();
        window.dispatchEvent(new CustomEvent('go:sidebar-toggled', {detail: {collapsed}}));
      };
      const dur = getComputedStyle(aside).transitionDuration || '';
      const hasTransition = dur.split(',').some(part => parseFloat(part) > 0);
      if (!hasTransition) {
        notifyRaf = requestAnimationFrame(fire);
        return;
      }
      onTransitionEnd = event => {
        if (event.target !== aside) return;
        if (event.propertyName !== 'width' && event.propertyName !== 'flex-basis') return;
        fire();
      };
      aside.addEventListener('transitionend', onTransitionEnd);
      notifyTimer = setTimeout(fire, 220);
    }

    function setCollapsed(next, {persist = true, restoreFocus = false} = {}) {
      const target = Boolean(next);
      if (target === collapsed) return;
      collapsed = target;
      syncCollapseUi();
      if (persist) {
        try {
          if (collapsed) localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1');
          else localStorage.removeItem(SIDEBAR_COLLAPSED_KEY);
        } catch (_) {}
      }
      if (restoreFocus && !mobileMedia.matches) {
        if (collapsed) expandBtn?.focus({preventScroll: true});
        else collapseBtn?.focus({preventScroll: true});
      }
      notifySidebarToggled();
    }

    syncCollapseUi();
    collapseBtn?.addEventListener('click', () => setCollapsed(true, {restoreFocus: true}));
    expandBtn?.addEventListener('click', () => setCollapsed(false, {restoreFocus: true}));
    registerShortcut('mod+b', () => {
      if (!mobileMedia.matches) setCollapsed(!collapsed);
    }, {description: '折叠或展开赛事目录'});

    const maxWidth = () => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, (window.innerWidth - 520) / remSize()));
    const current = () => {
      const value = parseFloat(getComputedStyle(root).getPropertyValue('--sidebar-width'));
      return Number.isFinite(value) ? value : 17.25;
    };
    const persist = value => { try { localStorage.setItem(SIDEBAR_KEY, String(value)); } catch (_) {} };
    const clearStored = () => { try { localStorage.removeItem(SIDEBAR_KEY); } catch (_) {} };
    let userWidth = null;
    try {
      const stored = parseFloat(localStorage.getItem(SIDEBAR_KEY));
      if (Number.isFinite(stored) && stored >= SIDEBAR_MIN && stored <= SIDEBAR_MAX) userWidth = stored;
    } catch (_) {}

    function syncAria(value = current()) {
      const now = clamp(value, SIDEBAR_MIN, SIDEBAR_MAX);
      const max = Math.max(maxWidth(), now);
      handle.setAttribute('aria-valuemin', String(SIDEBAR_MIN));
      handle.setAttribute('aria-valuemax', max.toFixed(2));
      handle.setAttribute('aria-valuenow', now.toFixed(2));
      handle.setAttribute('aria-valuetext', `${now.toFixed(2)} rem`);
    }

    function apply(value, save) {
      const width = clamp(value, SIDEBAR_MIN, maxWidth());
      root.style.setProperty('--sidebar-width', `${width.toFixed(2)}rem`);
      if (save) {
        userWidth = width;
        persist(width.toFixed(2));
      }
      syncAria(width);
      return width;
    }

    function reset() {
      userWidth = null;
      root.style.removeProperty('--sidebar-width');
      clearStored();
      requestAnimationFrame(() => syncAria());
    }

    if (userWidth != null) apply(userWidth, false);
    else requestAnimationFrame(() => syncAria());

    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = current();
      try { handle.setPointerCapture(event.pointerId); } catch (_) {}
      document.body.classList.add('sidebar-resizing');
      const move = moveEvent => apply(startWidth + (moveEvent.clientX - startX) / remSize(), false);
      const end = endEvent => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', end);
        handle.removeEventListener('pointercancel', end);
        document.body.classList.remove('sidebar-resizing');
        try { handle.releasePointerCapture(endEvent.pointerId); } catch (_) {}
        const width = current();
        userWidth = width;
        persist(width.toFixed(2));
        syncAria(width);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    });

    handle.addEventListener('dblclick', event => {
      event.preventDefault();
      reset();
    });

    handle.addEventListener('keydown', event => {
      const step = event.shiftKey ? 2 : 0.5;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        apply(current() - step, true);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        apply(current() + step, true);
      } else if (event.key === 'Home') {
        event.preventDefault();
        reset();
      } else if (event.key === 'End') {
        event.preventDefault();
        apply(maxWidth(), true);
      }
    });

    window.addEventListener('resize', () => {
      if (userWidth != null) apply(Math.min(userWidth, maxWidth()), false);
      else syncAria();
    });

    window.GoViewerSidebar = {
      reset,
      width: () => Math.round(current() * 100) / 100,
      min: SIDEBAR_MIN,
      max: () => Math.round(maxWidth() * 100) / 100,
      isCollapsed: () => collapsed,
      setCollapsed,
      toggle: () => { if (!mobileMedia.matches) setCollapsed(!collapsed); }
    };
  }

  /* ---------------------------------------------------------
     命令菜单：可见入口 + Ctrl/Cmd+K；搜索人物、赛事、当前届对局，
     并提供“进入试下研究”、核查、主题、呈现与导出等快捷动作。
     --------------------------------------------------------- */
  function initCommands() {
    if (!document.getElementById('btnCommand') || document.getElementById('commandDialog')) return;
    document.body.insertAdjacentHTML('beforeend', `<dialog id="commandDialog" class="command-dialog" aria-labelledby="commandTitle">
    <div class="command-head">
      <div class="command-head-text">
        <span class="command-title" id="commandTitle">全站搜索</span>
      </div>
      <button class="close-btn" id="commandClose" type="button" aria-label="关闭搜索">${window.GoViewerIcons.svg('x')}</button>
    </div>
    <div class="command-search">
      ${window.GoViewerIcons.svg('search')}
      <input id="commandInput" type="text" role="combobox" aria-label="搜索命令、棋手、赛事或对局" aria-autocomplete="list" aria-expanded="true" aria-controls="commandList" aria-activedescendant="" placeholder="搜棋手、赛事、对局，或“棋手A 棋手B”查交锋…" autocomplete="off" spellcheck="false">
    </div>
    <div class="command-list" id="commandList" role="listbox" aria-label="搜索结果与快捷操作"></div>
    <div class="command-foot">
      <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
      <span><kbd>Enter</kbd> 执行</span>
      <span><kbd>Esc</kbd> 关闭</span>
      <span class="command-count" id="commandCount" role="status" aria-live="polite"></span>
      <button type="button" class="btn btn-small" id="commandRetry" hidden>重试</button>
    </div>
  </dialog>`);
    const dialog = document.getElementById('commandDialog');
    const input = document.getElementById('commandInput');
    const list = document.getElementById('commandList');
    const count = document.getElementById('commandCount');
    const retryButton = document.getElementById('commandRetry');
    const trigger = document.getElementById('btnCommand');
    if (!dialog || !input || !list || !trigger) return;
    let items = [], active = -1, lastFocus = null, explicitSelection = false, enterQuery = null, composing = false;
    let exactPlayerId = null;
    let remoteQuery = '', remotePlayersConfirmed = false, remotePairPlayers = new Map(), remotePairConfirmed = false, remoteSearchFailed = false;
    let remoteMatches = [], remotePlayers = [], remoteEditions = [], remoteTimer = 0, remoteToken = 0;
    let pendingRemoteSearch = null, remoteController = null, remoteContextPending = false;
    let localMatcher = null;
    const standalone = !document.getElementById('mainView');
    const searchQuery = value => normalize(value).trim().replace(/\s+/g, ' ');
    const spoilerHidden = () => window.GoViewerSpoiler?.isHidden?.() || document.body.dataset.spoiler === 'hidden';
    const safeEditionMatch = M.editionIdentityMatch;
    const settingsCommand = {
      section: 'view', label: '打开界面设置', icon: 'palette',
      keywords: '设置 主题 外观 深色 浅色 密度 字体 字号 配色 颜色 zebra theme settings',
      run: () => {
        const menu = document.getElementById('uiSettingsMenu') || document.querySelector('#homeTheme details');
        if (menu) {
          menu.open = true;
          menu.querySelector('summary')?.focus();
        }
      }
    };
    const tableOpen = () => !document.getElementById('tableView')?.hidden;
    const editMode = () => document.body.classList.contains('edit-mode');
    const isWiki = () => document.getElementById('btnViewWiki')?.classList.contains('active');
    const isDraw = () => document.getElementById('btnViewDraw')?.classList.contains('active');
    const isVertical = () => document.body.dataset.bracketOrientation === 'vertical';
    const currentEdition = () => window.GoViewerNavigate?.currentEdition?.() || '';
    const currentData = () => allData[currentEdition()] || null;

    function canUse(id) {
      const element = document.getElementById(id);
      if (!element || element.hidden || element.disabled) return false;
      if (element.classList.contains('edit-only') && !editMode()) return false;
      return true;
    }
    function click(id) {
      const element = document.getElementById(id);
      if (element && !element.disabled) element.click();
    }
    function currentMatches() {
      const data = currentData();
      if (!data || data.tournament?.category === 'archive_only') return [];
      return (data.rounds || []).flatMap(round => (round.matches || []).map(match => ({round, match})));
    }
    function latestFirst(a, b) {
      return (b.round.round_order - a.round.round_order)
        || String(b.match.date || '').localeCompare(String(a.match.date || ''))
        || ((b.match.match_number || 0) - (a.match.match_number || 0));
    }
    function matchNames(match) {
      return M.participants(match).map(player => player?.name_zh || player?.id || '待定');
    }
    function matchText(match) {
      return matchNames(match).join(' / ');
    }

    const comparisonCommands = [
      {section: 'nav', label: '对手交锋', icon: 'person', keywords: '对手 交锋 head-to-head', run: () => { location.href = window.GoViewerSpoiler.href('head-to-head.html'); }},
      {section: 'nav', label: '多棋手对比', icon: 'users', keywords: '棋手对比 多人对比 compare', run: () => { location.href = window.GoViewerSpoiler.href('compare.html'); }},
    ];
    function commandDefinitions() {
      if (standalone) return [
        {section: 'nav', label: '赛事资料', icon: 'calendar', keywords: '赛事 目录', run: () => { location.href = 'tournaments.html'; }},
        {section: 'nav', label: '年度对局', icon: 'calendar', keywords: '年度 历史 对局 列表 annual games', run: () => { location.href = 'annual.html'; }},
        {section: 'nav', label: '人物档案', icon: 'person', keywords: '人物 棋手 档案 people players', run: () => { location.href = 'players.html'; }},
        ...comparisonCommands,
        {section: 'nav', label: '等级分', icon: 'trophy', keywords: '等级分 榜单', run: () => { location.href = 'ratings.html'; }},
        settingsCommand,
        {section: 'view', id: 'spoiler-toggle', label: document.body.dataset.spoiler === 'hidden' ? '关闭防剧透模式（显示赛果）' : '开启防剧透模式（隐藏赛果）', meta: '隐藏晋级、战绩等结果线索', icon: 'eye', keywords: '防剧透 剧透 隐藏 赛果 spoiler', run: () => window.GoViewerSpoiler?.toggle?.()},
      ];
      const isPublic = window.GO_STATS_DATA_MODE === 'public';
      const exportButton = document.getElementById('btnExportBracket');
      const definitions = [
        {section: 'nav', id: 'annual', label: '打开年度对局', meta: '按年份倒序浏览历史对局', icon: 'calendar', keywords: '年度 历史 对局 列表 annual games', run: () => { location.href = 'annual.html'; }},
        {section: 'nav', id: 'people', label: '打开人物档案', meta: isPublic ? '检索与筛选人物档案' : '检索、筛选与管理人物档案', icon: 'person', keywords: '人物 棋手 档案 people players', run: () => { location.href = 'players.html'; }},
        ...comparisonCommands,
        {section: 'nav', id: 'ratings', label: '打开等级分', meta: '榜单、对比与走势', icon: 'trophy', keywords: '等级分 榜单 排名 对比 走势 ratings ranking', run: () => { location.href = 'ratings.html'; }},
        ...(!isPublic ? [
          {section: 'nav', id: 'review', label: (window.GoViewerReview && window.GoViewerReview.commandLabel) || '核查队列', meta: '连续核查、记录结论与撤销', icon: 'review', keywords: '核查 问题 review issue', run: () => click('btnReview'), element: 'btnReview'},
          {section: 'nav', id: 'history', label: '打开修改历史', meta: '按届次、对局与日期筛选', icon: 'history', keywords: '修改 历史 撤销 history undo', run: () => click('btnHistory'), element: 'btnHistory'},
        ] : []),
        ...(!spoilerHidden() ? [{section: 'nav', id: 'roster', label: '查看本届参赛名单', meta: '本届已登记棋手与规模', icon: 'users', keywords: '参赛 名单 棋手 roster players', run: () => click('btnEditionRoster')}] : []),
        ...(!isPublic ? [
          {section: 'nav', id: 'entry', label: '新增比赛', meta: '分步录入，草稿不进入正式目录', icon: 'edit', keywords: '新增 比赛 录入 entry', run: () => click('btnEntry'), element: 'btnEntry'},
        ] : []),
        {section: 'view', id: 'table', label: tableOpen() ? '返回对阵图' : '打开对局表格', meta: tableOpen() ? '关闭表格筛选与列表' : '按赛事、届次、轮次筛选对局', icon: tableOpen() ? 'bracket' : 'table', keywords: '对局 表格 列表 table bracket', run: () => click(tableOpen() ? 'btnViewChart' : 'btnViewTable')},
        ...(!document.getElementById('btnViewWiki')?.closest('.view-toggle-group')?.hidden && !document.getElementById('btnViewWiki')?.hidden
          ? [{section: 'view', id: 'presentation', label: isWiki() ? '切换为卡片式对阵' : '切换为紧凑表格式对阵', meta: `当前：${isDraw() ? '抽签展板式' : isWiki() ? '紧凑表格式' : '卡片式'}`, icon: 'bracket', keywords: '卡片 紧凑 呈现 布局 modern wiki', run: () => click(isWiki() ? 'btnViewModern' : 'btnViewWiki')}]
          : []),
        ...(!document.getElementById('btnViewDraw')?.hidden && !isDraw() ? [{section: 'view', id: 'presentation-draw', label: '切换为抽签展板式对阵', meta: '按比赛日与原始签位自下而上展示', icon: 'bracket', keywords: '抽签 展板 签位 draw', run: () => click('btnViewDraw')}] : []),
        ...(!document.getElementById('orientationToggleGroup')?.hidden ? [{section: 'view', id: 'orientation', label: isVertical() ? '切换为横版对阵' : '切换为竖版对阵', meta: `当前：${isVertical() ? '竖版（自上而下）' : '横版（自左向右）'}`, icon: 'bracket', keywords: '横版 竖版 方向 orientation horizontal vertical', run: () => click(isVertical() ? 'btnOrientHorizontal' : 'btnOrientVertical')}] : []),
        ...(!spoilerHidden() && canUse('btnExportBracket') ? [{section: 'view', id: 'export', label: exportButton.textContent.trim(), meta: '导出 PNG 或 SVG', icon: 'download', keywords: '导出 对阵图 图片 svg png export', run: () => click('btnExportBracket')}] : []),
        {section: 'view', id: 'sidebar-toggle', label: window.GoViewerSidebar?.isCollapsed?.() ? '展开赛事目录' : '收起赛事目录', meta: `${isMac ? '⌘B' : 'Ctrl+B'} · 切换左侧列表显示`, icon: 'sidebar', keywords: '侧栏 目录 折叠 收起 展开 sidebar collapse', run: () => window.GoViewerSidebar?.toggle?.()},
        settingsCommand,
        {section: 'view', id: 'spoiler-toggle', label: document.body.dataset.spoiler === 'hidden' ? '关闭防剧透模式（显示赛果）' : '开启防剧透模式（隐藏赛果）', meta: '隐藏晋级、战绩等结果线索', icon: 'eye', keywords: '防剧透 剧透 隐藏 赛果 spoiler', run: () => window.GoViewerSpoiler?.toggle?.()},
        ...(!isPublic ? [{section: 'view', id: 'edit-mode', label: editMode() ? '关闭编辑模式' : '开启编辑模式', meta: editMode() ? '退出编辑' : '允许修改资料与棋谱关联', icon: 'edit', keywords: '编辑 模式 edit', run: () => click('btnEditMode'), element: 'btnEditMode'}] : [])
      ];
      return definitions.filter(item => !item.element || canUse(item.element));
    }

    function matchesCommand(item, query) {
      if (!query) return true;
      const haystack = normalize([item.label, item.meta, item.keywords, item.section === 'nav' ? '前往' : '视图'].join(' '));
      return haystack.includes(query);
    }

    function playerScore(player, query, currentAliases = aliases) {
      return M.playerSearchScore(player, query, currentAliases);
    }

    function headToHeadHref(playerA, playerB) {
      const url = 'head-to-head.html?' + new URLSearchParams({a: playerA.id, b: playerB.id});
      return window.GoViewerSpoiler?.href ? window.GoViewerSpoiler.href(url) : url;
    }

    function headToHeadSideDetail(player, disambiguate) {
      const rawRegion = player?.nationality ? flags.info(player.nationality).name : '';
      const region = rawRegion && rawRegion !== '—' ? rawRegion : '';
      const kiin = player?.default_kiin ? String(player.default_kiin).trim() : '';
      const parts = [];
      if (region) parts.push(region);
      if (kiin && kiin !== region && (disambiguate || !region)) parts.push(kiin);
      if (disambiguate) {
        parts.push(...M.supplementaryPlayerNames(player));
        const birth = String(player.birth_date || '').trim();
        if (/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(birth)) parts.push(`${birth} 生`);
      }
      return parts.join('·');
    }

    function headToHeadDetails(players) {
      const byName = new Map();
      for (const player of players) {
        const name = player.name_zh || player.id;
        if (!byName.has(name)) byName.set(name, new Map());
        byName.get(name).set(player.id, player);
      }
      const details = new Map();
      for (const group of byName.values()) {
        const entries = [...group.values()].map(player => [player.id, headToHeadSideDetail(player, group.size > 1)]);
        for (const [id, detail] of entries) {
          const collision = entries.some(([other, text]) => other !== id && text === detail);
          details.set(id, {
            text: collision ? [detail, `编号 ${id}`].filter(Boolean).join('·') : detail,
            disambiguate: group.size > 1,
          });
        }
      }
      return details;
    }

    function headToHeadMeta(detailA, detailB) {
      if (!detailA && !detailB) return '查看双方交锋';
      return `${detailA || '—'} / ${detailB || '—'} · 查看双方交锋`;
    }

    function mergePlayers(...lists) {
      const players = new Map();
      for (const list of lists) for (const player of Array.isArray(list) ? list : []) {
        if (player?.id) players.set(player.id, {...players.get(player.id), ...player});
      }
      return [...players.values()];
    }

    function playerResponseOk(result) {
      return result?.status === 'fulfilled' && Array.isArray(result.value?.items);
    }

    function playerResponseComplete(result, limit) {
      if (!playerResponseOk(result)) return false;
      const {items, total} = result.value;
      return Number.isFinite(total) ? total <= items.length : items.length < limit;
    }

    function cancelRemoteSearch() {
      clearTimeout(remoteTimer);
      pendingRemoteSearch = null;
      remoteController?.abort();
      remoteController = null;
      remoteToken += 1;
      if (remoteContextPending) remoteQuery = '';
      remoteContextPending = false;
    }

    function startPendingSearch() {
      if (!pendingRemoteSearch) return;
      clearTimeout(remoteTimer);
      const start = pendingRemoteSearch;
      pendingRemoteSearch = null;
      start();
    }

    function matchLocalPlayers(players, currentAliases) {
      if (!players.length) return () => [];
      if (!localMatcher || localMatcher.players !== players || localMatcher.length !== players.length
          || localMatcher.first !== players[0] || localMatcher.ids !== currentAliases.ids || localMatcher.names !== currentAliases.names) {
        localMatcher = {players, length: players.length, first: players[0], ids: currentAliases.ids, names: currentAliases.names,
          find: M.createPlayerQueryMatcher(players, currentAliases)};
      }
      return localMatcher.find;
    }

    function collect(query) {
      const q = searchQuery(query);
      const groups = [];
      exactPlayerId = null;
      const definitions = commandDefinitions().filter(item => matchesCommand(item, q));
      for (const [section, label] of [['nav', '前往'], ['view', '视图与外观']]) {
        const sectionItems = definitions.filter(item => item.section === section).map(item => ({
          kind: 'command', label: item.label, meta: item.meta, icon: item.icon, run: item.run
        }));
        if (sectionItems.length) groups.push({key: section, label, items: sectionItems});
      }

      if (q) {
        const localPlayers = standalone ? [] : (window.PLAYERS_DATA?.length ? window.PLAYERS_DATA : playerDirectory);
        const currentAliases = {
          ids: window.PLAYER_ID_ALIASES || aliases.ids || {},
          names: window.PLAYER_NAME_ALIASES || aliases.names || {},
        };
        const localCandidates = matchLocalPlayers(localPlayers, currentAliases);
        const currentPlayers = mergePlayers(localCandidates(q),
          remoteQuery === q ? remotePlayers : []);
        const exactPlayers = currentPlayers.filter(player => playerScore(player, q, currentAliases) === 0);
        if (exactPlayers.length === 1) exactPlayerId = exactPlayers[0].id;
        const pairMatches = M.resolveHeadToHeadPairs(
          q,
          term => mergePlayers(localCandidates(term),
            remoteQuery === q ? (remotePairPlayers.get(term) || []) : []),
          {hasFullPlayerMatch: currentPlayers.length > 0, exactFullPlayerCount: exactPlayers.length, aliases: currentAliases, limit: 6}
        );
        if (pairMatches.length) {
          const detailsA = headToHeadDetails(pairMatches.map(pair => pair.playerA));
          const detailsB = headToHeadDetails(pairMatches.map(pair => pair.playerB));
          const matchedHeadToHead = pairMatches.map(pair => {
            const nameA = pair.playerA.name_zh || pair.playerA.id;
            const nameB = pair.playerB.name_zh || pair.playerB.id;
            const detailA = detailsA.get(pair.playerA.id), detailB = detailsB.get(pair.playerB.id);
            return {
              kind: 'head-to-head',
              label: `${nameA} 对 ${nameB}`,
              playerAId: pair.playerA.id,
              playerBId: pair.playerB.id,
              exact: pair.exact && (!window.GoStatsDataClient || (remoteQuery === q && remotePairConfirmed)),
              meta: headToHeadMeta(detailA.text, detailB.text),
              disambiguate: detailA.disambiguate || detailB.disambiguate,
              badge: '对手交锋',
              icon: 'users',
              run: () => { location.href = headToHeadHref(pair.playerA, pair.playerB); }
            };
          });
          groups.push({key: 'head-to-head', label: '对手交锋', items: matchedHeadToHead});
        }
        const matchedPlayers = currentPlayers
          .map(player => ({player, score: playerScore(player, q, currentAliases)}))
          .sort((a, b) => a.score - b.score || String(a.player.name_zh || '').localeCompare(String(b.player.name_zh || ''), 'zh-CN'))
          .slice(0, 6)
          .map(({player}) => ({
            kind: 'player',
            label: player.name_zh || player.id,
            playerId: player.id,
            exact: player.id === exactPlayerId,
            meta: [...M.supplementaryPlayerNames(player), flags.info(player.nationality).name || ''].filter(Boolean).join(' · '),
            iconHtml: player.nationality ? flags.html({nationality: player.nationality}) : svg('person'),
            run: () => {
              if (standalone || spoilerHidden()) location.href = window.GoViewerSpoiler.href('player.html?id=' + encodeURIComponent(player.id));
              else window.showPlayer(player.id);
            }
          }));
        if (matchedPlayers.length) groups.push({key: 'players', label: '棋手', items: matchedPlayers});

          const hideContext = spoilerHidden();
        const localEditions = (window.TOURNAMENTS_INDEX || indexList)
          .filter(edition => safeEditionMatch(edition, q) || normalize([edition.tournament_short, edition.tournament_name,
            `${M.editionLabel(edition)}`, edition.edition_number, edition.year, spoilerHidden() ? '' : edition.champion,
            spoilerHidden() ? '' : edition.runner_up, edition.id].join(' ')).includes(q))
          .sort((a, b) => (b.seq || 0) - (a.seq || 0));
        const seenEditions = new Set();
        const combinedEditions = [];
        for (const list of [remoteQuery === q ? remoteEditions : [], localEditions]) {
          for (const edition of list) {
            if (!edition || !edition.id || seenEditions.has(edition.id) || (hideContext && !safeEditionMatch(edition, q))) continue;
            seenEditions.add(edition.id);
            combinedEditions.push(edition);
          }
        }
        if (hideContext) combinedEditions.sort((a,b) => Number(b.year || 0) - Number(a.year || 0) || String(a.id).localeCompare(String(b.id)));
        const matchedEditions = combinedEditions
          .slice(0, 6)
          .map(edition => ({
            kind: 'edition',
            label: M.editionListTitle(edition),
            meta: [edition.year, spoilerHidden() ? '' : (edition.champion ? '冠军 '+edition.champion : '冠军待定')].filter(Boolean).join(' · '),
            badge: edition.id === currentEdition() ? '当前' : '',
            icon: 'calendar',
            run: () => {
              if (standalone) location.href = window.GoViewerSpoiler.href('tournaments.html?ed=' + encodeURIComponent(edition.id));
              else if (window.GoViewerEditor?.enabled()) window.GoViewerEditor.open('editions', edition.id);
              else window.GoViewerNavigate?.loadEdition?.(edition.id);
            }
          }));
        if (matchedEditions.length) groups.push({key: 'editions', label: '赛事', items: matchedEditions});

        const localMatches = (hideContext ? [] : currentMatches())
          .filter(({round, match}) => normalize([round.round_name, match.bracket_code,
            matchText(match), spoilerHidden() ? null : M.matchResult(match), M.dateLabel(match.date), match.id,
            match.sgf?.present ? '有棋谱 棋谱' : '', '对局 比赛 match'].join(' ')).includes(q))
          .sort(latestFirst);
        const seenMatchIds = new Set(localMatches.map(({match}) => match.id));
        const extraRemote = (!hideContext && remoteQuery === q ? remoteMatches : [])
          .filter(item => item && item.id && item.category !== 'archive_only' && !seenMatchIds.has(item.id));
        const matchedMatches = [
          ...localMatches.slice(0, 5).map(({round, match}) => ({
            kind: 'match',
            label: `${round.round_name} · ${matchText(match)}`,
            meta: [spoilerHidden() ? '' : M.matchResult(match), M.dateLabel(match.date), match.sgf?.present || match.has_sgf ? '有棋谱' : ''].filter(Boolean).join(' · '),
            icon: 'bracket',
            run: () => window.GoViewerEditor?.enabled() ? window.GoViewerEditor.open('matches', match.id) : window.GoViewerNavigate?.showMatchDetails?.(match)
          })),
          ...extraRemote.slice(0, Math.max(0, 5 - localMatches.length)).map(item => ({
            kind: 'match',
            label: `${item.tournament_short || ''} · ${item.round_name || ''} · ${matchText(item)}`,
            meta: [spoilerHidden() ? '' : M.matchResult(item), M.dateLabel(item.date), item.has_sgf || item.sgf?.present ? '有棋谱' : ''].filter(Boolean).join(' · '),
            icon: 'bracket',
            run: () => {
              if (standalone) location.href = 'tournaments.html?' + new URLSearchParams({ed: item.edition_id, match: item.id, ...(item.has_sgf ? {tab: 'sgf'} : {})});
              else if (window.GoViewerEditor?.enabled()) window.GoViewerEditor.open('matches', item.id);
              else if (window.GoViewerTable?.focusMatch) window.GoViewerTable.focusMatch(item.id, item.edition_id);
              else window.GoViewerNavigate?.focusMatch?.(item.id, item.edition_id);
            }
          })),
        ];
        if (!hideContext && (matchedPlayers.length || matchedEditions.length || matchedMatches.length)) matchedMatches.push({
          kind: 'all-matches', label: '查看符合条件的对局', icon: 'table',
          run: () => {
            if (!standalone && window.GoViewerTable?.openQuery) window.GoViewerTable.openQuery(query.trim());
            else location.href = 'annual.html?' + new URLSearchParams({q: query.trim()});
          }
        });
        if (matchedMatches.length) groups.push({key: 'matches', label: '对局', items: matchedMatches});

        const dataClient = window.GoStatsDataClient;
        if (dataClient && (typeof dataClient.search === 'function' || typeof dataClient.catalogSearch === 'function' || typeof dataClient.searchPlayers === 'function' || typeof dataClient.searchComparePlayers === 'function') && remoteQuery !== q) {
          cancelRemoteSearch();
          const token = remoteToken;
          const sideSplits = M.parseHeadToHeadQuery(query, {preserveCase: true});
          const sideTerms = [...new Set(sideSplits.flat())];
          const searchSide = typeof dataClient.searchComparePlayers === 'function'
            ? dataClient.searchComparePlayers.bind(dataClient)
            : typeof dataClient.searchPlayers === 'function'
              ? dataClient.searchPlayers.bind(dataClient)
              : null;
          const candidateLimit = 50;
          const pairSearch = sideTerms.length > 0 && Boolean(searchSide);
          pendingRemoteSearch = async () => {
            const term = Array.from(String(query).normalize('NFKC').trim().replace(/\s+/g, ' ')).slice(0, 40).join('');
            const controller = new AbortController();
            remoteController = controller;
            remoteContextPending = true;
            const options = {signal: controller.signal};
            const loadContext = () => Promise.allSettled([
              !hideContext && typeof dataClient.search === 'function'
                ? dataClient.search({q: term, page: 1, page_size: 6, sort: 'date_desc'}, options)
                : Promise.resolve({items: []}),
              typeof dataClient.catalogSearch === 'function'
                ? dataClient.catalogSearch(term, 6, options)
                : Promise.resolve({editions: [], items: []}),
            ]);
            const updateResults = () => {
              if (!dialog.open || token !== remoteToken || searchQuery(input.value) !== q) return;
              render(input.value);
              if (enterQuery === q) {
                enterQuery = null;
                submit(false);
              }
            };
            try {
              // 明确按回车查交锋时，先核对身份；普通搜索及浏览候选仍并行读取赛事、对局。
              let contextTask = pairSearch && enterQuery === q ? null : loadContext();
              let fullIdentity, pairResults;
              if (pairSearch) {
                const terms = [term, ...sideTerms];
                const results = typeof dataClient.searchComparePlayerTerms === 'function'
                  ? await dataClient.searchComparePlayerTerms(terms, candidateLimit, options)
                  : await Promise.allSettled(terms.map(value => searchSide(value, candidateLimit, options)));
                [fullIdentity, ...pairResults] = results;
              } else {
                [fullIdentity] = await Promise.allSettled([typeof dataClient.searchPlayers === 'function'
                  ? dataClient.searchPlayers(term, 20, options) : Promise.resolve({items: []})]);
                pairResults = [];
              }
              if (token !== remoteToken) return;
              remoteQuery = q;
              remoteMatches = [];
              remoteEditions = [];
              const fullSearchSucceeded = playerResponseOk(fullIdentity);
              const fullIdentityComplete = playerResponseComplete(fullIdentity, pairSearch ? candidateLimit : 20);
              remotePlayersConfirmed = fullSearchSucceeded && (!sideTerms.length || fullIdentityComplete);
              remotePlayers = fullIdentity?.value?.items || [];
              const nextPairPlayers = new Map();
              const completeTerms = new Set();
              for (let i = 0; i < sideTerms.length; i += 1) {
                const key = normalize(sideTerms[i]);
                if (playerResponseOk(pairResults[i])) {
                  nextPairPlayers.set(key, pairResults[i].value.items);
                }
                if (playerResponseComplete(pairResults[i], candidateLimit)) completeTerms.add(key);
              }
              remotePairPlayers = nextPairPlayers;
              const sidesConfirmed = pairResults.length === sideTerms.length && pairResults.every(playerResponseOk);
              remoteSearchFailed = !fullSearchSucceeded || !sidesConfirmed;
              const noExactPlayer = term => {
                const candidates = mergePlayers(localCandidates(term), nextPairPlayers.get(term) || []);
                return candidates.every(p => playerScore(p, term, currentAliases) !== 0);
              };
              // 一个切分已确定有一侧没有精确姓名时，另一侧即使返回满页也不会产生精确配对。
              const splitsComplete = sideSplits.every(parts => {
                const [left, right] = parts.map(normalize);
                return (completeTerms.has(left) && completeTerms.has(right))
                  || (completeTerms.has(left) && noExactPlayer(left))
                  || (completeTerms.has(right) && noExactPlayer(right));
              });
              remotePairConfirmed = remotePlayersConfirmed && sideTerms.length > 0 && sidesConfirmed
                && splitsComplete;
              updateResults();
              if (token !== remoteToken) return;
              contextTask ||= loadContext();
              const [matches, catalog] = await contextTask;
              if (token !== remoteToken) return;
              remoteSearchFailed ||= matches.status === 'rejected' || catalog.status === 'rejected';
              remoteMatches = matches.value?.items || [];
              const cat = catalog.value || {};
              const eds = Array.isArray(cat.editions) && cat.editions.length ? cat.editions : [];
              remoteEditions = eds.length ? eds : (cat.items || [])
                .map(it => it.kind === 'tournament' && it.latest_edition_id ? {
                  id: it.latest_edition_id,
                  tournament_id: it.id,
                  tournament_short: it.short_name || it.name_zh || it.id,
                  tournament_name: it.name_zh || it.short_name || it.id,
                  edition_number: it.latest_edition_number ?? null,
                  year: it.latest_year ?? null,
                  champion: it.champion || '',
                  runner_up: '',
                  seq: 0,
                } : it)
                .filter(it => it && it.id && it.kind !== 'tournament');
              remoteContextPending = false;
              remoteController = null;
              updateResults();
            } catch (_) {
              if (token === remoteToken) {
                remoteQuery = q;
                remoteMatches = [];
                remoteEditions = [];
                remotePlayers = [];
                remotePlayersConfirmed = false;
                remotePairPlayers = new Map();
                remotePairConfirmed = false;
                remoteSearchFailed = true;
                remoteContextPending = false;
                remoteController = null;
                enterQuery = null;
                if (dialog.open && searchQuery(input.value) === q) render(input.value);
              }
            }
          };
          remoteTimer = setTimeout(startPendingSearch, 120);
        }
      }

      const studies = (spoilerHidden() ? [] : currentMatches())
        .filter(({match}) => match.sgf?.present)
        .filter(({round, match}) => !q || normalize([round.round_name, matchText(match), M.dateLabel(match.date),
          match.bracket_code, match.id, '研究 试下 棋谱 study'].join(' ')).includes(q))
        .sort(latestFirst)
        .slice(0, q ? 5 : 4)
        .map(({round, match}) => ({
          kind: 'study',
          label: `进入研究 · ${matchText(match)}`,
          meta: `${round.round_name} · ${M.dateLabel(match.date)} · ${match.sgf.main_line_moves || 0} 手`,
          badge: '试下',
          icon: 'play',
          run: () => {
            window.GoViewerNavigate?.showMatchDetails?.(match);
            if (window.GoViewerSgf?.openStudy) window.GoViewerSgf.openStudy(match.id);
            else window.GoViewerSgf?.openMatch?.(match.id);
          }
        }));
      if (studies.length) groups.push({key: 'studies', label: '研究', items: studies});
      return groups;
    }

    function iconHtml(item) {
      if (item.iconHtml) return item.iconHtml;
      return svg(item.icon || 'arrow');
    }

    function render(query) {
      const selected = explicitSelection ? items[active] : null;
      const groups = collect(query);
      const order = ['nav', 'head-to-head', 'players', 'editions', 'matches', 'studies', 'view'];
      groups.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      items = [];
      let index = 0;
      let markup = '';
      for (const group of groups) {
        markup += `<div class="command-group" data-command-group="${E(group.key)}" role="group" aria-label="${E(group.label)}">` +
          `<div class="command-group-label" aria-hidden="true">${E(group.label)}</div>`;
        for (const item of group.items) {
          item.domId = `command-option-${index}`;
          item.index = index;
          items.push(item);
          markup += `<div class="command-option${item.disambiguate ? ' command-option-disambiguated' : ''}" role="option" id="${item.domId}" tabindex="-1" data-command-index="${index}" aria-selected="false">` +
            `<span class="command-option-icon" aria-hidden="true">${iconHtml(item)}</span>` +
            `<span class="command-option-text"><span class="command-option-label">${text(item.label)}</span>` +
            `${item.meta ? `<span class="command-option-meta">${text(item.meta)}</span>` : ''}</span>` +
            `${item.badge ? `<span class="command-option-badge">${text(item.badge)}</span>` : ''}</div>`;
          index += 1;
        }
        markup += '</div>';
      }
      const emptyHint = window.GoStatsDataClient?.isPublic
        ? '试试棋手姓名、赛事简称、年份，或输入“试下”“设置”。'
        : '试试姓名、赛事简称、年份，或输入“试下”“待核”“设置”。';
      const pending = Boolean(pendingRemoteSearch || remoteContextPending);
      const failed = !pending && !!remoteQuery && remoteQuery === searchQuery(query) && remoteSearchFailed;
      list.setAttribute('aria-busy', String(pending));
      list.innerHTML = markup || (pending || failed
        ? `<div class="command-empty"><strong>${pending ? '正在搜索…' : '搜索未完成'}</strong></div>`
        : `<div class="command-empty"><strong>没有匹配的结果</strong><p>${emptyHint}</p></div>`);
      retryButton.hidden = !failed;
      if (count) {
        count.classList.toggle('sr-only', pending && !items.length);
        count.textContent = failed ? '部分搜索失败，按 Enter 重试'
          : pending ? '正在搜索…' : `${items.length} 项`;
      }
      const selectedIndex = selected ? items.findIndex(item => {
        if (item.kind !== selected.kind) return false;
        if (item.kind === 'head-to-head') return item.playerAId === selected.playerAId && item.playerBId === selected.playerBId;
        if (item.kind === 'player') return item.playerId === selected.playerId;
        return item.label === selected.label && item.meta === selected.meta;
      }) : -1;
      explicitSelection = selectedIndex >= 0;
      const exactHeadToHead = items.filter(item => item.kind === 'head-to-head' && item.exact);
      const exactPlayers = items.filter(item => item.kind === 'player' && item.exact);
      active = selectedIndex >= 0
        ? selectedIndex
        : exactHeadToHead.length === 1
          ? items.indexOf(exactHeadToHead[0])
          : exactPlayers.length === 1
            ? items.indexOf(exactPlayers[0])
            : items.length ? 0 : -1;
      setActive(active, false);
    }

    function invalidateSearch() {
      cancelRemoteSearch();
      localMatcher = null;
      remoteQuery = '';
      remotePlayers = [];
      remotePlayersConfirmed = false;
      remotePairPlayers = new Map();
      remotePairConfirmed = false;
      remoteSearchFailed = false;
      remoteMatches = [];
      remoteEditions = [];
      if (dialog.open) render(input.value);
    }
    window.addEventListener('go:spoiler-changed', invalidateSearch);
    window.addEventListener('go-stats:version-changed', invalidateSearch);
    window.addEventListener('go:edition-changed', invalidateSearch);

    function setActive(next, scroll = true) {
      if (!items.length) {
        active = -1;
        input.removeAttribute('aria-activedescendant');
        return;
      }
      active = (next + items.length) % items.length;
      list.querySelectorAll('.command-option.is-active').forEach(element => {
        element.classList.remove('is-active');
        element.setAttribute('aria-selected', 'false');
      });
      const element = document.getElementById(items[active].domId);
      if (!element) return;
      element.classList.add('is-active');
      element.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', element.id);
      if (scroll) element.scrollIntoView({block: 'nearest'});
    }

    function focusInput() {
      input.focus({preventScroll: true});
      input.select();
    }

    function close(restore = true) {
      if (!dialog.open) return;
      dialog.close();
      cancelRemoteSearch();
      localMatcher = null;
      enterQuery = null;
      if (remoteSearchFailed) {
        remoteQuery = '';
        remoteSearchFailed = false;
      }
      if (restore && lastFocus instanceof HTMLElement && lastFocus.isConnected) {
        lastFocus.focus({preventScroll: true});
      }
      lastFocus = null;
    }

    function open() {
      if (dialog.open) { focusInput(); return; }
      if (document.querySelector('dialog[open]')) return;
      lastFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : trigger;
      const dropdown = document.getElementById('searchDropdown');
      if (dropdown) dropdown.style.display = 'none';
      document.getElementById('searchInput')?.setAttribute('aria-expanded', 'false');
      input.value = '';
      explicitSelection = false;
      render('');
      dialog.showModal();
      requestAnimationFrame(focusInput);
    }

    function execute(item) {
      if (!item || typeof item.run !== 'function') return;
      close(true);
      try { item.run(); } catch (error) { console.error('命令执行失败', error); }
    }

    function retrySearch(enter) {
      remoteQuery = '';
      remoteSearchFailed = false;
      enterQuery = enter;
      render(input.value);
      startPendingSearch();
    }
    retryButton.addEventListener('click', () => {
      input.focus();
      retrySearch(null);
    });

    function submit(retry = true) {
      const q = searchQuery(input.value);
      if (explicitSelection || !q) {
        if (active >= 0) execute(items[active]);
        return;
      }
      if (window.GoStatsDataClient && remoteQuery !== q) {
        enterQuery = q;
        startPendingSearch();
        return;
      }
      const exactHeadToHead = items.filter(item => item.kind === 'head-to-head' && item.exact);
      const exact = items.filter(item => item.kind === 'player' && item.exact);
      const choices = items.filter(item => item.kind !== 'all-matches');
      if (exactHeadToHead.length === 1 && (!window.GoStatsDataClient || remotePairConfirmed)) execute(exactHeadToHead[0]);
      else if (exact.length === 1 && (!window.GoStatsDataClient || remotePlayersConfirmed)) execute(exact[0]);
      else if (remoteContextPending) {
        enterQuery = q;
      } else if (choices.length === 1 && choices[0].kind === 'command') execute(choices[0]);
      else if (remoteSearchFailed) {
        if (retry) retrySearch(q);
        else if (count) count.textContent = '部分搜索失败，按 Enter 重试';
      } else if (count && choices.length) count.textContent = '请先选择一项';
    }
    const refresh = () => {
      explicitSelection = false;
      enterQuery = null;
      cancelRemoteSearch();
      render(input.value);
    };
    input.addEventListener('compositionstart', () => { composing = true; enterQuery = null; });
    input.addEventListener('compositionend', () => { composing = false; refresh(); });
    input.addEventListener('input', event => { if (!event.isComposing && !composing) refresh(); });
    input.addEventListener('keydown', event => {
      if (event.isComposing || composing || event.keyCode === 229) return;
      if (event.key === 'ArrowDown') { event.preventDefault(); explicitSelection = true; setActive(active + 1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); explicitSelection = true; setActive(active - 1); }
      else if (event.key === 'Home') { event.preventDefault(); explicitSelection = true; setActive(0); }
      else if (event.key === 'End') { event.preventDefault(); explicitSelection = true; setActive(items.length - 1); }
      else if (event.key === 'Enter') {
        event.preventDefault();
        if (!event.repeat) submit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    });
    list.addEventListener('mousemove', event => {
      const option = event.target.closest('[data-command-index]');
      if (option) setActive(Number(option.dataset.commandIndex), false);
    });
    list.addEventListener('click', event => {
      const option = event.target.closest('[data-command-index]');
      if (option) execute(items[Number(option.dataset.commandIndex)]);
    });
    document.getElementById('commandClose')?.addEventListener('click', () => close(true));
    dialog.addEventListener('click', event => { if (event.target === dialog) close(true); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(true); });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') event.stopPropagation();
    });

    const label = document.getElementById('commandShortcutLabel');
    if (label) label.textContent = shortcutLabel;
    const triggerLabel = document.querySelector('.command-trigger-kbd');
    if (triggerLabel) triggerLabel.textContent = shortcutLabel;
    trigger.title = '全站搜索（' + shortcutLabel + '）';
    trigger.setAttribute('aria-controls', dialog.id);
    trigger.setAttribute('aria-keyshortcuts', (isMac ? 'Meta+K' : 'Control+K') + ' /');
    trigger.addEventListener('click', open);

    registerShortcut('mod+k', () => {
      if (dialog.open) focusInput();
      else open();
    }, {description: '打开命令菜单', dialogId: 'commandDialog'});

    window.addEventListener('keydown', event => {
      const safe = window.GoViewerUI?.isSearchShortcut?.(event) ??
        (!event.defaultPrevented && !event.isComposing && event.keyCode !== 229 &&
          ['/', '／'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey &&
          !(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable],[role="textbox"]')) &&
          !document.querySelector('dialog[open],.modal-overlay.open'));
      if (!safe || event.repeat) return;
      event.preventDefault();
      open();
    });
    window.GoViewerCommand = {open, close: () => close(true), isOpen: () => dialog.open};
  }

  // 在各子页脚本初始化前挂载统一顶栏与「界面设置」下拉。
  function mountStandaloneHeader() {
    const {standalonePage: active} = document.body.dataset;
    const hasBoard = ['annual', 'player', 'h2h', 'compare'].includes(active) &&
      !document.body.classList.contains('player-opponents-page');
    const navItems = [
      {key: 'home', label: '首页', href: 'index.html'},
      {key: 'tournaments', label: '赛事资料', href: 'tournaments.html'},
      {key: 'annual', label: '年度对局', href: 'annual.html'},
      {key: 'players', label: '人物档案', href: 'players.html'},
      {key: 'ratings', label: '等级分', href: 'ratings.html'}
    ];
    const navHtml = navItems.map(item => {
      const isCurrent = item.key === active || (item.key === 'players' && ['player', 'h2h', 'compare'].includes(active));
      return `<a class="nav-link${isCurrent ? ' is-active' : ''}" href="${item.href}"${isCurrent ? ' aria-current="page"' : ''}>${item.label}</a>`;
    }).join('');
    const settingsMenuHtml = `
      <details class="ui-settings-menu" id="uiSettingsMenu">
        <summary class="btn btn-sm ui-settings-trigger" id="btnUiSettings" aria-haspopup="true">界面设置</summary>
        <div class="ui-settings-panel" role="group" aria-label="界面设置">
          <div class="ui-settings-row">
            <span class="ui-settings-label">外观主题</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="外观主题">
              <button class="view-toggle-btn" id="btnThemeLight" data-theme-option="light" type="button" aria-pressed="false" title="浅色外观">浅色</button>
              <button class="view-toggle-btn" id="btnThemeDark" data-theme-option="dark" type="button" aria-pressed="false" title="深色外观">深色</button>
              <button class="view-toggle-btn" id="btnThemeAuto" data-theme-option="auto" type="button" aria-pressed="false" title="跟随系统外观">跟随系统</button>
            </div>
          </div>
          <div class="ui-settings-row">
            <label class="ui-settings-label" for="rngDensity">密度</label>
            <div class="ui-settings-slider-wrap">
              <input class="ui-settings-range" id="rngDensity" data-density-range type="range" min="0" max="2" step="1" value="0" aria-valuetext="紧凑">
              <span class="ui-settings-value" data-density-value aria-hidden="true">紧凑</span>
            </div>
          </div>
          <div class="ui-settings-row ui-settings-row--width">
            <label class="ui-settings-label" for="rngUiWidth">横向宽度</label>
            <div class="ui-settings-slider-wrap">
              <input class="ui-settings-range" id="rngUiWidth" data-ui-width-range type="range" min="40" max="100" step="1" value="70" aria-label="横向宽度">
              <span class="ui-settings-value" id="valUiWidth" data-ui-width-value>默认</span>
              <button class="btn btn-sm ui-settings-reset" id="btnUiWidthReset" data-ui-width-reset type="button" title="恢复默认宽度" disabled>重置</button>
            </div>
          </div>
          <div class="ui-settings-row">
            <label class="ui-settings-label" for="rngFontScale">字号</label>
            <div class="ui-settings-slider-wrap">
              <input class="ui-settings-range" id="rngFontScale" data-font-scale-range type="range" min="90" max="125" step="5" value="100" aria-label="字号">
              <span class="ui-settings-value" data-font-scale-value>100%</span>
              <button class="btn btn-sm ui-settings-reset" data-font-scale-reset type="button" title="恢复默认字号" disabled>重置</button>
            </div>
          </div>
          <div class="ui-settings-row">
            <span class="ui-settings-label">界面字体</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="界面字体">
              <button class="view-toggle-btn" data-ui-font-option="sans" type="button" aria-pressed="true" title="全站默认使用思源黑体">思源黑体</button>
              <button class="view-toggle-btn" data-ui-font-option="serif" type="button" aria-pressed="false" title="全站使用思源宋体">思源宋体</button>
              <button class="view-toggle-btn" data-ui-font-option="kai" type="button" aria-pressed="false" title="全站使用霞鹜文楷">霞鹜文楷</button>
            </div>
          </div>
          <div class="ui-settings-row">
            <span class="ui-settings-label">对局配色</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="对局配色">
              <button class="view-toggle-btn" data-result-color-option="off" type="button" aria-pressed="true" title="对局列表与对阵图使用素色，突出胜方">素色</button>
              <button class="view-toggle-btn" data-result-color-option="on" type="button" aria-pressed="false" title="对局列表与对阵图以红胜绿负标示">红绿</button>
            </div>
          </div>
          <details class="ui-settings-advanced" id="uiSettingsAdvanced">
            <summary class="ui-settings-advanced-summary">更多设置</summary>
            <div class="ui-settings-advanced-body">
              <div class="ui-settings-row">
                <span class="ui-settings-label">纸面色调</span>
                <div class="view-toggle-group ui-settings-group" role="group" aria-label="纸面色调">
                  <button class="view-toggle-btn" data-tone-option="paper" type="button" aria-pressed="true" title="温润宣纸档案底色（默认）">宣纸</button>
                  <button class="view-toggle-btn" data-tone-option="snow" type="button" aria-pressed="false" title="接近纯白的洁净纸面">净白</button>
                  <button class="view-toggle-btn" data-tone-option="neutral" type="button" aria-pressed="false" title="清爽淡灰中性底色">素白</button>
                  <button class="view-toggle-btn" data-tone-option="celadon" type="button" aria-pressed="false" title="清淡竹青青瓷底色">青瓷</button>
                  <button class="view-toggle-btn" data-tone-option="parchment" type="button" aria-pressed="false" title="复古缃黄棋谱纸面">缃黄</button>
                </div>
              </div>
              <div class="ui-settings-row">
                <span class="ui-settings-label">表格底色</span>
                <div class="view-toggle-group ui-settings-group" role="group" aria-label="表格底色">
                  <button class="view-toggle-btn" data-table-zebra-option="on" type="button" aria-pressed="true" title="启用奇偶双色交错底色，便于横向核对长行">交错</button>
                  <button class="view-toggle-btn" data-table-zebra-option="off" type="button" aria-pressed="false" title="使用统一纯白或纯黑底色">纯色</button>
                </div>
              </div>
              <div class="ui-settings-row">
                <span class="ui-settings-label">预设</span>
                <div class="view-toggle-group ui-settings-group" role="group" aria-label="预设">
                  <button class="view-toggle-btn" data-preset-option="archive" type="button" aria-pressed="true" title="档案（浅色紧凑）">档案</button>
                  <button class="view-toggle-btn" data-preset-option="reading" type="button" aria-pressed="false" title="阅读（随系统标准）">阅读</button>
                  <button class="view-toggle-btn" data-preset-option="present" type="button" aria-pressed="false" title="演示（深色大字）">演示</button>
                  <button class="view-toggle-btn" data-preset-option="spoiler" type="button" aria-pressed="false" title="观赛（隐藏赛果）">观赛</button>
                  <button class="view-toggle-btn" data-preset-option="print" type="button" aria-pressed="false" title="打印（素色浅底）">打印</button>
                </div>
              </div>
              <div class="ui-settings-row">
                <span class="ui-settings-label">标题字体</span>
                <div class="view-toggle-group ui-settings-group" role="group" aria-label="标题字体">
                  <button class="view-toggle-btn" data-title-font-option="inherit" type="button" aria-pressed="false" title="标题跟随正文字体">同正文</button>
                  <button class="view-toggle-btn" data-title-font-option="serif" type="button" aria-pressed="true" title="标题使用思源宋体">宋体</button>
                  <button class="view-toggle-btn" data-title-font-option="kai" type="button" aria-pressed="false" title="标题使用霞鹜文楷">文楷</button>
                  <button class="view-toggle-btn" data-title-font-option="sans" type="button" aria-pressed="false" title="标题使用思源黑体">黑体</button>
                </div>
              </div>
              ${hasBoard ? `
              <div class="ui-settings-row">
                <span class="ui-settings-label">棋盘</span>
                <div class="view-toggle-group ui-settings-group" role="group" aria-label="棋盘">
                  <button class="view-toggle-btn" data-board-option="wood" type="button" aria-pressed="true">木纹</button>
                  <button class="view-toggle-btn" data-board-option="plain" type="button" aria-pressed="false">素色</button>
                  <button class="view-toggle-btn" data-board-option="contrast" type="button" aria-pressed="false">高对比</button>
                </div>
              </div>` : ''}
            </div>
          </details>
        </div>
      </details>`;
    const header = document.createElement('header');
    header.className = 'app-header app-header--standalone app-header--global';
    const compactProfile = active === 'player';
    const linksId = compactProfile ? 'playerGlobalLinks' : 'globalNav';
    const actionsId = compactProfile ? 'playerGlobalActions' : 'globalActions';
    header.innerHTML = `
      <a class="header-brand header-brand-link" href="index.html" aria-label="返回首页">
        <span class="logo-badge" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M11.315 10.908A8.5 8.5 0 1 1 21.092 20.685A9.4 9.4 0 0 0 11.315 10.908Z" fill="currentColor"/><circle cx="11.7" cy="20.3" r="6.7" stroke="currentColor" stroke-width="2.2"/></svg></span>
        <span class="brand-title">经纬·WeiqiStats</span>
      </a>
      <nav class="global-nav" id="${linksId}" aria-label="全局导航">${navHtml}</nav>
      <button class="command-trigger global-search-trigger" id="btnCommand" type="button" aria-label="全站搜索" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K /" title="全站搜索">${window.GoViewerIcons.svg('search')}<span class="command-trigger-label">搜索</span><kbd class="command-trigger-kbd">${shortcutLabel}</kbd></button>
      <button id="${compactProfile ? 'playerGlobalMenu' : 'btnNavToggle'}" class="btn header-menu-trigger" type="button" aria-expanded="false" aria-controls="${linksId} ${actionsId}">菜单</button>
      <div class="header-actions" id="${actionsId}">
        <button type="button" class="btn btn-sm spoiler-toggle-btn" id="btnSpoilerToggle" aria-pressed="false" title="隐藏胜负及可推知结果的内容，按区块揭示">防剧透</button>
        ${settingsMenuHtml}
      </div>`;
    document.body.insertBefore(header, document.body.firstChild);
    window.GoViewerHeader?.init();
  }

  function initUiSettingsMenu() {
    const menu = document.getElementById('uiSettingsMenu');
    const panel = menu?.querySelector('.ui-settings-panel');
    if (panel && !document.body.classList.contains('home-page') && window.GoViewerFlags && !panel.querySelector('[data-flag-basis]')) {
      panel.querySelector('.ui-settings-row').insertAdjacentHTML('afterend', `
        <div class="ui-settings-row">
          <span class="ui-settings-label">棋手旗帜</span>
          <div class="view-toggle-group ui-settings-group" role="group" aria-label="棋手旗帜">
            <button class="view-toggle-btn" type="button" data-flag-basis="association" title="按当时棋院显示，缺少棋院时使用原籍">棋院</button>
            <button class="view-toggle-btn" type="button" data-flag-basis="nationality">原籍</button>
            <button class="view-toggle-btn" type="button" data-flag-basis="hidden">不显示</button>
          </div>
        </div>`);
      const buttons = panel.querySelectorAll('[data-flag-basis]');
      const sync = () => buttons.forEach(btn => {
        const active = btn.dataset.flagBasis === window.GoViewerFlags.getBasis();
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      buttons.forEach(btn => btn.addEventListener('click', () => {
        window.GoViewerFlags.setBasis(btn.dataset.flagBasis);
      }));
      window.addEventListener('go:flag-basis-changed', sync);
      sync();
    }
    if (panel?.querySelector('[data-flag-basis]') && !panel.querySelector('[data-opp-region-basis]')) {
      panel.querySelector('.ui-settings-advanced-body')?.insertAdjacentHTML('beforeend', `
        <div class="ui-settings-row">
          <span class="ui-settings-label">对手地区统计</span>
          <div class="view-toggle-group ui-settings-group" role="group" aria-label="对手地区统计">
            <button class="view-toggle-btn" type="button" data-opp-region-basis="association" title="按对局当时所属棋院归类；不确定时用原籍">棋院</button>
            <button class="view-toggle-btn" type="button" data-opp-region-basis="nationality">原籍</button>
          </div>
        </div>`);
      const flags = window.GoViewerFlags;
      const buttons = panel.querySelectorAll('[data-opp-region-basis]');
      const sync = () => {
        const basis = flags.getOpponentRegionBasis();
        buttons.forEach(btn => {
          const active = btn.dataset.oppRegionBasis === basis;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      };
      buttons.forEach(btn => btn.addEventListener('click', () => flags.setOpponentRegionBasis(btn.dataset.oppRegionBasis)));
      window.addEventListener('go:opponent-region-basis-changed', sync);
      sync();
    }
    if (panel && !document.body.classList.contains('home-page') && !panel.querySelector('[data-current-rank-pref]')) {
      panel.querySelector('.ui-settings-advanced-body')?.insertAdjacentHTML('afterbegin', `
        <div class="ui-rank-settings">
          <label class="ui-settings-check" title="优先显示对局时段位，缺失时显示当前段位"><input type="checkbox" data-current-rank-pref="enabled">显示段位</label>
          <fieldset class="ui-rank-scopes" data-current-rank-scopes aria-label="显示场合">
            <label class="ui-settings-check"><input type="checkbox" data-current-rank-pref="profiles">棋手资料与名录</label>
            <label class="ui-settings-check"><input type="checkbox" data-current-rank-pref="events">参赛名单与对阵图</label>
            <label class="ui-settings-check"><input type="checkbox" data-current-rank-pref="games">对局与交锋记录</label>
          </fieldset>
        </div>`);
    }
    if (document.body?.dataset.standalonePage) {
      window.GoViewerTheme?.init?.({buttonsRoot: menu || document});
    }
    window.GoViewerUiStyle?.init?.({buttonsRoot: menu || document});
    window.GoViewerUiWidth?.init?.({controlsRoot: menu || document});
    window.GoViewerPrefs?.init?.({controlsRoot: menu || document});
    if (!menu || menu.dataset.settingsBound === '1') return;
    menu.dataset.settingsBound = '1';
    const summary = menu.querySelector('summary');
    if (panel) {
      const bar = document.createElement('div');
      bar.className = 'ui-settings-mobile-bar';
      const title = document.createElement('strong');
      title.textContent = '界面设置';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'btn btn-sm';
      dismiss.textContent = '关闭';
      dismiss.setAttribute('aria-label', '关闭界面设置');
      dismiss.addEventListener('click', () => {
        menu.open = false;
        summary?.focus();
      });
      bar.append(title, dismiss);
      panel.prepend(bar);
    }
  }

  if (document.body?.dataset.standalonePage) {
    mountStandaloneHeader();
  }

  function initExpandAll(button, content = document.getElementById(button.getAttribute('aria-controls'))) {
    content ||= button.closest('dialog') || document.querySelector('main');
    if (!content) return;
    if (content.id) button.setAttribute('aria-controls', content.id);
    const isVisible = entry => {
      const control = entry.matches('details') ? entry.querySelector('summary') : entry;
      return control?.getClientRects().length && getComputedStyle(control).visibility === 'visible'
        && !control.matches(':disabled, [aria-disabled="true"]') && !control.closest('[inert]')
        && !entry.parentElement.closest('details:not([open])');
    };
    const entries = () => [...content.querySelectorAll('[data-expand-entry]')].filter(isVisible);
    const isClosed = entry => entry.matches('details:not([open]), [aria-expanded="false"]');
    const openDetails = scope => {
      for (const details of scope.querySelectorAll('details[data-expand-entry]:not([open])')) {
        if (details.open || !isVisible(details)) continue;
        details.open = true;
        details.dispatchEvent(new Event('go:expand-all'));
        openDetails(details);
      }
    };
    const sync = () => {
      const visible = entries();
      if (!visible.length && document.activeElement === button) {
        const heading = content.querySelector('h1, h2, h3') || document.getElementById('btnViewChart');
        if (heading && !heading.matches('button')) heading.tabIndex = -1;
        heading?.focus({preventScroll: true});
      }
      button.toggleAttribute('hidden', !visible.length);
      const label = !visible.length || visible.some(isClosed) ? '展开全部' : '收起全部';
      if (button.textContent !== label) button.textContent = label;
    };
    let frame = 0;
    const scheduleSync = () => {
      if (frame || !button.isConnected) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // 导出截图临时隐藏了展开控件，等屏幕布局恢复后再判断可见性。
        if (document.body.classList.contains('export-capture')) return scheduleSync();
        sync();
      });
    };
    const observer = new MutationObserver(scheduleSync);
    observer.observe(content, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded', 'open', 'hidden']
    });
    content.closest('details')?.addEventListener('toggle', scheduleSync);
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('go:spoiler-changed', scheduleSync);
    button.addEventListener('click', () => {
      const visible = entries();
      const expand = visible.some(isClosed);
      const eventName = expand ? 'go:expand-all' : 'go:collapse-all';
      const viewport = content.closest('#viewport');
      const scroller = (viewport && /^(auto|scroll)$/.test(getComputedStyle(viewport).overflowY) ? viewport
        : content.closest('.app-container')) || document.scrollingElement;
      const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
      const nearest = visible.find(entry => entry.getBoundingClientRect().bottom > top);
      const anchor = nearest?.closest('[data-series-id], [data-tie-id], [data-match-id], details[id], section[id]') || nearest;
      const anchorAttribute = ['data-series-id', 'data-tie-id', 'data-match-id', 'id']
        .find(attribute => anchor?.hasAttribute(attribute));
      const anchorSelector = anchorAttribute
        ? '[' + anchorAttribute + '="' + CSS.escape(anchor.getAttribute(anchorAttribute)) + '"]' : '';
      const anchorTop = anchor?.getBoundingClientRect().top;
      if (!expand) {
        for (const details of visible.filter(entry => entry.matches('details[open]')).reverse()) {
          details.open = false;
          details.dispatchEvent(new Event(eventName));
        }
      }
      const batches = new Map();
      for (const entry of visible.filter(entry => !entry.matches('details') && isClosed(entry) === expand)) {
        const batch = entry.closest('[data-expand-batch]');
        if (!batch) { entry.click(); continue; }
        if (!batches.has(batch)) batches.set(batch, []);
        batches.get(batch).push(entry);
      }
      for (const [batch, controls] of batches) batch.dispatchEvent(new CustomEvent(eventName, {detail: controls}));
      if (expand) openDetails(content);
      if (anchor) {
        const candidates = [anchor, anchorSelector && content.querySelector(anchorSelector),
          content.querySelector('h1, h2, h3')];
        const current = candidates.find(node => node?.getClientRects?.().length);
        if (current) scroller.scrollTop += current.getBoundingClientRect().top - anchorTop;
      }
      sync();
    });
    sync();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('go:spoiler-changed', scheduleSync);
    };
  }
  window.GoViewerExpandAll = initExpandAll;

  /* ---------------------------------------------------------
     全站防剧透模式：隐藏胜负结果，支持点击单局/卡片单独揭示，
     并在存储受限场景通过 URL ?spoiler=1 在站内导航间安全透传。
     --------------------------------------------------------- */
  // Local reveals are UI-only and reset when navigating to a different view.
  const spoilerSections = [
    ['#viewport', '对阵图', '后续轮次的名单、连线和擂台次序可能透露胜者。'],
    ['#tableView', '对局表格', '对阵、轮次和筛选结果可能透露晋级情况。'],
    ['#bannerPodium', '本届名次', '包括冠军、名次和总比分。'],
    ['#annualList', '年度对局列表', '后续轮次的对阵和列表中的记录可能透露晋级情况。'],
    ['#playerCareerStats', '概览统计', '胜负、冠军数和等级分可能反映最新赛果。'],
    ['#career', '生涯战绩', '包括历年矩阵、年度和区间统计。'],
    ['#playerGamesSection', '历史对局', '对手、轮次和对局数量可能透露晋级情况。'],
    ['#playerH2hSection', '对手交锋', '交锋次数和排序可能透露胜负。'],
    ['#h2hSummaryDetails', '交锋汇总', '显示双方交锋纪录、近期战绩和其他统计。'],
    ['#h2hBody', '逐局与番棋记录', '包含逐局名单、筛选、交锋比分和番棋局数。'],
    ['#compareBody', '棋手对比结果', '排名、图表和汇总数值可能透露胜负。'],
    ['#ratingsContent', '等级分排行', '排名、分数和走势可能透露近期赛果。'],
    ['#matchDialogBody', '对局资料', '包括胜者、比分、实数和判定。'],
    ['.player-opponents-page main', '交锋记录', '对手名单、排序和交手次数可能透露胜负。'],
    ['.sgf-info', '棋谱解说与变化', '解说、后续变化和资料可能直接透露结果。'],
  ];
  const spoilerExportControls = '#btnExportBracket, #exportDialog, #btnExportCareer, #btnExportAnalytics, #playerStatsExportDialog, #btnExportGamesCsv, #compareExportActions, #compareExportDialog, #compareMarkdownDialog, [data-year-export], [data-interval-export]';
  const spoilerGates = new Map();
  function spoilerContext() {
    const params = new URLSearchParams(location.search);
    return [location.pathname, ...['ed','scope','view','mode','id','year','a','b','players','match'].map(key => params.get(key) || '')].join('|');
  }
  let spoilerRoute = spoilerContext();

  function resetSpoilerSection(target) {
    const gate = spoilerGates.get(target);
    if (!gate) return;
    const unlocked = target.hasAttribute('data-spoiler-unlocked');
    target.removeAttribute('data-spoiler-unlocked');
    if (unlocked && target.id === 'matchDialogBody') target.dispatchEvent(new Event('go:match-spoiler-toggle'));
    gate.button.setAttribute('aria-expanded', 'false');
    gate.button.textContent = '显示' + gate.label;
  }

  function resetSpoilerSections() {
    spoilerGates.forEach((_, target) => resetSpoilerSection(target));
  }

  function installSpoilerSections() {
    const route = spoilerContext();
    if (route !== spoilerRoute) {
      spoilerRoute = route;
      resetSpoilerSections();
    }
    for (const [target, gate] of spoilerGates) {
      if (!target.isConnected) {
        gate.box.remove();
        spoilerGates.delete(target);
      }
    }
    if (!window.GoViewerSpoiler.isHidden()) return;
    for (const [selector, label, hint] of spoilerSections) {
      const target = document.querySelector(selector);
      if (!target || spoilerGates.has(target)) continue;
      const box = document.createElement('div');
      box.className = 'spoiler-gate';
      const note = document.createElement('span');
      note.textContent = hint;
      const button = document.createElement('button');
      button.className = 'btn btn-sm';
      button.type = 'button';
      button.textContent = '显示' + label;
      button.setAttribute('aria-expanded', 'false');
      if (target.id) button.setAttribute('aria-controls', target.id);
      button.addEventListener('click', () => {
        const open = target.toggleAttribute('data-spoiler-unlocked');
        button.setAttribute('aria-expanded', String(open));
        button.textContent = (open ? '隐藏' : '显示') + label;
        // Bracket connectors and responsive charts need their visible dimensions.
        if (open && target.id === 'viewport') target.dispatchEvent(new Event('go:bracket-revealed'));
        if (target.id === 'matchDialogBody') target.dispatchEvent(new Event('go:match-spoiler-toggle'));
        if (open) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
        if (selector === '.sgf-info') {
          target.dispatchEvent(new CustomEvent('go:sgf-spoiler-toggle', {bubbles: true, detail: {unlocked: open}}));
        }
      });
      box.append(button, note);
      if (['#viewport', '#tableView', '#bannerPodium'].includes(selector)) {
        box.classList.add('spoiler-local');
        button.title = hint;
        note.remove();
      }
      const anchor = selector === '.sgf-info'
        ? (target.closest('.sgf-side-slot') ? target : target.closest('.sgf-layout') || target)
        : target;
      anchor.before(box);
      spoilerGates.set(target, {box, button, label});
    }
  }

  function refreshSpoilerProtection() {
    resetSpoilerSections();
    installSpoilerSections();
    if (!window.GoViewerSpoiler.isHidden()) return;
    for (const dialog of document.querySelectorAll(spoilerExportControls)) {
      if (dialog instanceof HTMLDialogElement && dialog.open) dialog.close();
    }
  }

  function initSpoiler() {
    window.GoViewerSpoiler.resetSection = resetSpoilerSection;
    installSpoilerSections();
    const spoilerObserver = new MutationObserver(records => {
      if (!window.GoViewerSpoiler.isHidden()) return;
      // Status/count text updates do not require rescanning the page.
      if (records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.nodeType === 1))) installSpoilerSections();
    });
    spoilerObserver.observe(document.body, {subtree: true, childList: true});
    window.addEventListener('popstate', installSpoilerSections);
    window.addEventListener('go:spoiler-changed', refreshSpoilerProtection);
    // Defense in depth for shortcuts and already-open export dialogs.
    document.addEventListener('click', event => {
      if (!window.GoViewerSpoiler.isHidden() || !(event.target instanceof Element)) return;
      if (!event.target.closest(spoilerExportControls)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);

    function restoreTitles(rootEl = document) {
      rootEl.querySelectorAll('[data-spoiler-title]').forEach(el => {
        if (!el.getAttribute('title')) {
          el.setAttribute('title', el.dataset.spoilerTitle || '');
        }
        delete el.dataset.spoilerTitle;
      });
    }

    window.addEventListener('go:spoiler-changed', event => {
      if (!event.detail || !event.detail.hidden) restoreTitles(document);
    });

    // 悬停/聚焦未揭示的防剧透区域时临时移出原生 title，防止浏览器原生提示框直接剧透赛果或名次。
    function stripMaskedTitles(event) {
      if (!window.GoViewerSpoiler.isHidden() || !(event.target instanceof Element)) return;
      const el = event.target.closest('[title]');
      if (!el) return;
      if (el.closest('.spoiler-revealed')) return;
      const maskedHost = el.closest(
        '.career-matrix td, .wiki-r1-score, .wiki-score-td, .wiki-match-table, .match-card, .finals-container, ' +
        '.draw-winner-box, .series-game-row, .series-outcomes, .series-node, .finals-champion, ' +
        '.player-recent-form, .h2h-recent-form, .player-games-result, .annual-result-cell, ' +
        '.main-list-match, #matchesTableBody .match-result, .h2h-games-table td:is([data-label="胜者"], [data-label="赛果"]), .podium-box, .sgf-result-value'
      );
      if (!maskedHost) return;
      if (maskedHost.classList.contains('wiki-match-table') || maskedHost.classList.contains('match-card')) {
        const col = maskedHost.closest('.round-col');
        const isFirstRound = col && col === col.parentElement?.querySelector('.round-col');
        if (isFirstRound && !el.closest('.wiki-score-td, .wiki-r1-score, .player-outcome')) return;
      }
      el.dataset.spoilerTitle = el.getAttribute('title') || '';
      el.removeAttribute('title');
    }
    document.addEventListener('mouseover', stripMaskedTitles, true);
    document.addEventListener('focusin', stripMaskedTitles, true);

    // 统一单击揭示交互：
    // - 棋手世赛成绩表单元格：首次点击先揭示该格战绩与色块，再次点击才跳转对应届次；
    // - 对阵图第 2 轮起：点击单局卡片/表格可揭示该局晋级名单与比分，点击轮次标题可揭示整轮；
    // - 各类历史对局列表：点击赛果区揭示该局胜负，且绝不拦截「棋谱」或「定位」链接；
    // - 棋谱弹窗、冠亚台、近 10 局、交锋汇总：点击对应遮罩块即可单独揭示。
    document.addEventListener('click', event => {
      if (!window.GoViewerSpoiler.isHidden() || !(event.target instanceof Element)) return;
      const source = event.target;

      // 放行棋谱链接与定位链接，保证防剧透下可直接打开棋谱复盘
      if (source.closest('.player-games-sgf-btn, a[data-sgf-link="1"], .table-sgf, .table-locate, .series-toggle, .series-details, .match-details-btn, .series-game-replay, [data-sgf-open]')) return;

      // 1) 棋手世赛/国内成绩表单元格（含内部 <a>）：未揭示时先阻止跳转并揭示
      const careerTd = source.closest('.career-matrix td');
      if (careerTd && careerTd.querySelector('.career-result') && !careerTd.classList.contains('spoiler-revealed')) {
        event.preventDefault();
        event.stopPropagation();
        careerTd.classList.add('spoiler-revealed');
        restoreTitles(careerTd);
        return;
      }

      // 2) 对阵图第 2 轮起轮次标题：点击可整轮揭示/重新隐藏
      const roundHeader = source.closest('.round-col:not(:first-of-type) .wiki-round-pill, .round-col:not(:first-of-type) .round-title');
      if (roundHeader) {
        const col = roundHeader.closest('.round-col');
        if (col && !col.classList.contains('spoiler-revealed')) {
          event.preventDefault();
          event.stopPropagation();
          col.classList.add('spoiler-revealed');
          restoreTitles(col);
          return;
        }
      }

      // Reveal only the selected game, outcome row or award, not the full
      // final (and therefore not the adjacent games or the champion).
      const seriesResult = source.closest(
        '.series-game-winner, .series-game-result, .series-outcomes, .finals-score, .finals-champion, .finals-award-badge'
      );
      if (seriesResult) {
        const unit = seriesResult.closest('.series-game-row') || seriesResult;
        const action = seriesResult.closest('a[href], button, [role="button"], .wiki-finals-champion');
        if (action && unit.closest('.spoiler-revealed')) return;
        event.preventDefault();
        event.stopPropagation();
        unit.classList.toggle('spoiler-revealed');
        if (unit.classList.contains('spoiler-revealed')) restoreTitles(unit);
        return;
      }

      // 3) 对阵图第 2 轮起单局卡片/表格与抽签展板冠军/胜者框：未揭示时先阻止跳棋手页并揭示该局
      const laterCol = source.closest('.round-col:not(:first-of-type):not(.spoiler-revealed), .draw-stage-row:not(:first-of-type):not(.spoiler-revealed)');
      if (laterCol) {
        const matchUnit = source.closest('.wiki-match-table, .match-card, .finals-container, .wiki-finals-node, .draw-match-unit, .draw-final-unit, .draw-third-unit');
        if (matchUnit && !matchUnit.classList.contains('spoiler-revealed') && !source.closest('.match-details-btn')) {
          event.preventDefault();
          event.stopPropagation();
          matchUnit.classList.add('spoiler-revealed');
          restoreTitles(matchUnit);
          return;
        }
      }
      const winnerBox = source.closest('.draw-winner-box');
      if (winnerBox && !winnerBox.classList.contains('spoiler-revealed')) {
        event.preventDefault();
        event.stopPropagation();
        winnerBox.classList.add('spoiler-revealed');
        restoreTitles(winnerBox);
        return;
      }

      // 4) 横幅冠亚台：首次点击揭示冠亚与比分，再次点击才可点棋手名打开抽屉
      const podiumBox = source.closest('#bannerPodium .podium-box');
      if (podiumBox && !podiumBox.classList.contains('spoiler-revealed')) {
        event.preventDefault();
        event.stopPropagation();
        podiumBox.classList.add('spoiler-revealed');
        restoreTitles(podiumBox);
        return;
      }

      // 5) 棋手页/交锋页近 10 局圆点（含 <a>）：首次点击揭示全排圆点，再次点击才跳转对局
      const recentForm = source.closest('.player-recent-form, .h2h-recent-form');
      if (recentForm && !recentForm.classList.contains('spoiler-revealed')) {
        event.preventDefault();
        event.stopPropagation();
        recentForm.classList.add('spoiler-revealed');
        restoreTitles(recentForm);
        return;
      }

      // 6) 其他普通赛果、列表行与统计汇总块
      const teamScore = source.closest('.team-lineup-score-num, .team-lineup-note');
      if (teamScore) {
        teamScore.closest('.team-lineup-header')?.classList.toggle('spoiler-revealed');
        return;
      }
      const control = source.closest('a, button, input, select');
      const score = source.closest(
        '.wiki-score-td, .wiki-r1-score, .team-lineup-result, .player-outcome, .match-status-pill, .series-outcomes, ' +
        '.series-game-winner, .series-game-result, .finals-score, .finals-champion, .draw-winner-result, ' +
        '.main-list-method, #matchesTableBody .match-result, .annual-result-cell, ' +
        '.h2h-games-table td:is([data-label="胜者"], [data-label="赛果"]), ' +
        '.sgf-result-value, .sgf-meta-result, .sgf-result-comparison'
      );
      const target = score
        ? score.closest('.wiki-match-table, .wiki-r1-row, .team-lineup-game, .match-card, .series-game-row, .finals-container, .wiki-finals-node, .draw-winner-box, .main-list-match, tr[data-table-match], tr[data-annual-match], .h2h-games-table tr, .sgf-head-main, .sgf-meta-grid') || score
        : source.closest('.player-games-result, .player-games-summary, #playerCareerStats [data-kpi], #playerCareerTitles, #playerCareerAnalytics, .h2h-bar, .h2h-score, .h2h-special, .h2h-colors');
      if (!target || (control && !score)) return;
      // A masked result may itself open match details, or lie inside a link/button.
      // Reveal once, then let the next activation perform that original action.
      const activates = control || score?.closest(
        '[role="button"], .wiki-score-td, .wiki-r1-score'
      );
      if (activates && target.closest('.spoiler-revealed')) return;
      event.preventDefault();
      event.stopPropagation();
      target.classList.toggle('spoiler-revealed');
      if (target.classList.contains('spoiler-revealed')) restoreTitles(target);
    }, true);
  }

  function init() {
    initUiSettingsMenu();
    document.querySelectorAll('[data-expand-all]').forEach(button => initExpandAll(button));
    initSidebar();
    initSpoiler();
    initCommands();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
