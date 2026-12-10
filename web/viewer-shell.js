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
    const paths = {
      person: '<circle cx="12" cy="8" r="3.2" stroke="currentColor" stroke-width="1.6"/><path d="M5.5 20c.6-3.4 3.2-5.2 6.5-5.2s5.9 1.8 6.5 5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      review: '<rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" stroke-width="1.6"/><path d="m8 12 2.4 2.4L16 9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      history: '<path d="M4 11a8 8 0 1 1 2.6 5.9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4 5v6h6M12 8v5l3 2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6H5v2a4 4 0 0 0 4 4M16 6h3v2a4 4 0 0 1-4 4M12 13v4M9 20h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      users: '<circle cx="9" cy="8" r="2.8" stroke="currentColor" stroke-width="1.6"/><path d="M3.8 19c.5-2.9 2.7-4.5 5.2-4.5s4.7 1.6 5.2 4.5M16 6.2a2.6 2.6 0 0 1 0 5M17 14.6c2 .3 3.4 1.7 3.8 4.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      table: '<rect x="4" y="5" width="16" height="14" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M4 10h16M10 10v9" stroke="currentColor" stroke-width="1.6"/>',
      bracket: '<path d="M4 6h5v4H4zM4 14h5v4H4zM15 10h5v4h-5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 8h3v6h3M9 16h3v-2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      sun: '<circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.6"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      moon: '<path d="M20 14.2A8.2 8.2 0 0 1 9.8 4 8.2 8.2 0 1 0 20 14.2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
      monitor: '<rect x="3.5" y="4.5" width="17" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M9 20h6M12 16.5V20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      download: '<path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      play: '<circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.6"/><path d="m10 8.8 5 3.2-5 3.2V8.8Z" fill="currentColor"/>',
      calendar: '<rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M4 10h16M8 3.5V7M16 3.5V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      edit: '<path d="m5 19 3.5-.7L19 7.8 16.2 5 5.7 15.5 5 19Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m14.5 6.7 2.8 2.8" stroke="currentColor" stroke-width="1.6"/>',
      eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.8" stroke="currentColor" stroke-width="1.6"/>',
      sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M9.5 4.5v15" stroke="currentColor" stroke-width="1.6"/>',
      palette: '<circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.6"/><circle cx="9.2" cy="9.5" r="1.1" fill="currentColor"/><circle cx="14.2" cy="9" r="1.1" fill="currentColor"/><circle cx="8.6" cy="13.5" r="1.1" fill="currentColor"/><circle cx="14.5" cy="14.2" r="1.5" fill="currentColor"/>',
      arrow: '<path d="M5 12h14m-5-5 5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
    };
    return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">${paths[name] || paths.arrow}</svg>`;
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
    const mobileMedia = window.matchMedia('(max-width: 760px)');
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
    if (!document.getElementById('btnCommand')) return;
    document.body.insertAdjacentHTML('beforeend', `<dialog id="commandDialog" class="command-dialog" aria-labelledby="commandTitle">
    <div class="command-head">
      <div class="command-head-text">
        <span class="command-title" id="commandTitle">命令菜单</span>
      </div>
      <button class="close-btn" id="commandClose" type="button" aria-label="关闭命令菜单">×</button>
    </div>
    <div class="command-search">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="6" stroke="currentColor" stroke-width="1.6"/><path d="m15 15 5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      <input id="commandInput" type="text" role="combobox" aria-label="搜索命令、棋手、赛事或对局" aria-autocomplete="list" aria-expanded="true" aria-controls="commandList" aria-activedescendant="" placeholder="搜索棋手、赛事、对局，或输入命令…" autocomplete="off" spellcheck="false">
    </div>
    <div class="command-list" id="commandList" role="listbox" aria-label="命令与搜索结果"></div>
    <div class="command-foot">
      <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
      <span><kbd>Enter</kbd> 执行</span>
      <span><kbd>Esc</kbd> 关闭</span>
      <span class="command-count" id="commandCount" role="status" aria-live="polite"></span>
    </div>
  </dialog>`);
    const dialog = document.getElementById('commandDialog');
    const input = document.getElementById('commandInput');
    const list = document.getElementById('commandList');
    const count = document.getElementById('commandCount');
    const trigger = document.getElementById('btnCommand');
    if (!dialog || !input || !list || !trigger) return;
    let items = [], active = -1, lastFocus = null;
    let remoteQuery = '', remoteMatches = [], remotePlayers = [], remoteEditions = [], remoteTimer = 0, remoteToken = 0;
    const standalone = !document.getElementById('mainView');
    const currentDensity = () => window.GoViewerPrefs?.get?.().density || document.body.dataset.density || 'compact';
    const currentZebra = () => (window.GoViewerPrefs?.get?.().tableZebra ?? (document.body.dataset.tableZebra !== 'off'));
    const themeCommands = [
      ['light', '浅色外观', 'sun', '浅色 主题 外观 light'],
      ['dark', '深色外观', 'moon', '深色 主题 外观 dark'],
      ['auto', '跟随系统外观', 'monitor', '跟随 系统 自动 主题 auto'],
    ].map(([key, label, icon, keywords]) => ({section: 'view', label, icon, keywords,
      run: () => window.GoViewerTheme?.setPreference(key)}));
    const densityCommands = [
      ['compact', '界面密度：紧凑', 'table', '界面 密度 紧凑 高密度 compact'],
      ['standard', '界面密度：标准', 'table', '界面 密度 标准 standard'],
      ['comfortable', '界面密度：宽松', 'table', '界面 密度 宽松 comfortable'],
    ].map(([key, label, icon, keywords]) => ({
      section: 'view',
      id: `density-${key}`,
      label,
      meta: currentDensity() === key ? '当前' : '',
      icon,
      keywords,
      run: () => window.GoViewerPrefs?.update?.({density: key}),
    }));
    const zebraCommand = {
      section: 'view',
      id: 'table-zebra-toggle',
      label: currentZebra() ? '表格底色：关闭双色交错' : '表格底色：开启双色交错',
      meta: currentZebra() ? '当前：交错' : '当前：纯色',
      icon: 'table',
      keywords: '表格 列表 底色 交错 斑马纹 纯色 zebra',
      run: () => window.GoViewerPrefs?.update?.({tableZebra: !currentZebra()}),
    };
    const currentUiFont = () => window.GoViewerPrefs?.get?.().uiFont || document.body.dataset.uiFont || 'sans';
    const uiFontCommands = [
      ['sans', '界面字体：思源黑体', 'table', '界面 字体 黑体 思源黑体 sans font'],
      ['serif', '界面字体：思源宋体', 'table', '界面 字体 宋体 思源宋体 serif font'],
      ['kai', '界面字体：霞鹜文楷', 'table', '界面 字体 楷体 霞鹜文楷 kai font'],
    ].map(([key, label, icon, keywords]) => ({
      section: 'view',
      id: `ui-font-${key}`,
      label,
      meta: currentUiFont() === key ? '当前' : '',
      icon,
      keywords,
      run: () => window.GoViewerPrefs?.update?.({uiFont: key}),
    }));
    const currentTone = () => window.GoViewerPrefs?.get?.().tone || document.body.dataset.tone || 'paper';
    const toneCommands = [
      ['paper', '纸面色调：宣纸', 'palette', '色调 宣纸 暖灰 paper tone'],
      ['snow', '纸面色调：净白', 'palette', '色调 净白 纯白 白 snow white tone'],
      ['neutral', '纸面色调：素白', 'palette', '色调 素白 淡灰 neutral tone'],
      ['celadon', '纸面色调：青瓷', 'palette', '色调 青瓷 淡青 celadon tone'],
      ['parchment', '纸面色调：缃黄', 'palette', '色调 缃黄 古籍 羊皮纸 parchment tone'],
    ].map(([key, label, icon, keywords]) => ({
      section: 'view',
      id: `tone-${key}`,
      label,
      meta: currentTone() === key ? '当前' : '',
      icon,
      keywords,
      run: () => window.GoViewerPrefs?.update?.({tone: key}),
    }));
    const currentAccent = () => window.GoViewerPrefs?.get?.().accent || document.body.dataset.accent || 'indigo';
    const accentCommands = [
      ['indigo', '主色：黛蓝', 'palette', '主色 黛蓝 靛青 默认 indigo accent'],
      ['blue', '主色：群青', 'palette', '主色 群青 蓝 blue accent'],
      ['sky', '主色：天青', 'palette', '主色 天青 sky accent'],
      ['teal', '主色：松石', 'palette', '主色 松石 青绿 teal accent'],
      ['violet', '主色：紫棠', 'palette', '主色 紫棠 紫 violet accent'],
      ['plum', '主色：梅绛', 'palette', '主色 梅绛 粉紫 plum accent'],
      ['amber', '主色：榧木', 'palette', '主色 榧木 琥珀 amber accent'],
      ['ink', '主色：水墨', 'palette', '主色 水墨 灰墨 ink accent'],
    ].map(([key, label, icon, keywords]) => ({
      section: 'view',
      id: `accent-${key}`,
      label,
      meta: currentAccent() === key ? '当前' : '',
      icon,
      keywords,
      run: () => window.GoViewerPrefs?.update?.({accent: key}),
    }));
    const currentPreset = () => window.GoViewerPrefs?.get?.().preset || document.body.dataset.preset || 'archive';
    const presetCommands = [
      ['archive', '预设：档案', 'table', '预设 档案 默认 archive'],
      ['reading', '预设：阅读', 'monitor', '预设 阅读 reading'],
      ['present', '预设：演示', 'monitor', '预设 演示 投屏 present'],
      ['print', '预设：打印', 'table', '预设 打印 素色 print'],
    ].map(([key, label, icon, keywords]) => ({
      section: 'view',
      id: `preset-${key}`,
      label,
      meta: currentPreset() === key ? '当前' : '',
      icon,
      keywords,
      run: () => window.GoViewerPrefs?.applyPreset?.(key),
    }));

    const tableOpen = () => !document.getElementById('tableView')?.hidden;
    const editMode = () => document.body.classList.contains('edit-mode');
    const isWiki = () => document.getElementById('btnViewWiki')?.classList.contains('active');
    const isDraw = () => document.getElementById('btnViewDraw')?.classList.contains('active');
    const isVertical = () => document.body.dataset.bracketOrientation === 'vertical';
    const themePref = () => document.body.dataset.themePref || 'light';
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

    function commandDefinitions() {
      if (standalone) return [
        {section: 'nav', label: '赛事档案', icon: 'calendar', keywords: '赛事 目录', run: () => { location.href = 'tournaments.html'; }},
        {section: 'nav', label: '年度对局', icon: 'calendar', keywords: '年度 历史 对局 列表 annual games', run: () => { location.href = 'annual.html'; }},
        {section: 'nav', label: '人物档案', icon: 'person', keywords: '人物 棋手 档案 people players', run: () => { location.href = 'players.html'; }},
        {section: 'nav', label: '对手交锋', icon: 'person', keywords: '对手 交锋', run: () => { location.href = 'head-to-head.html'; }},
        {section: 'nav', label: '等级分', icon: 'trophy', keywords: '等级分 榜单', run: () => { location.href = 'ratings.html'; }},
        ...themeCommands,
        ...densityCommands,
        zebraCommand,
        ...uiFontCommands,
        ...toneCommands,
        ...accentCommands,
        ...presetCommands,
        {
          section: 'view',
          id: 'result-color-toggle',
          label: document.body.dataset.resultColor === 'on' ? '关闭对局配色（恢复素色）' : '开启对局红胜绿负配色',
          meta: document.body.dataset.resultColor === 'on' ? '当前：红胜绿负' : '当前：素色',
          icon: 'palette',
          keywords: '对局 胜负 配色 红绿 素色 颜色 result color',
          run: () => window.GoViewerPrefs?.update?.({resultColor: document.body.dataset.resultColor !== 'on'}),
        },
        {section: 'view', id: 'spoiler-toggle', label: document.body.dataset.spoiler === 'hidden' ? '关闭防剧透模式（显示赛果）' : '开启防剧透模式（隐藏赛果）', meta: '可点击单局单独揭示', icon: 'eye', keywords: '防剧透 剧透 隐藏 赛果 spoiler', run: () => window.GoViewerSpoiler?.toggle?.()},
      ];
      const isPublic = window.GO_STATS_DATA_MODE === 'public';
      const definitions = [
        {section: 'nav', id: 'annual', label: '打开年度对局', meta: '按年份倒序浏览历史对局', icon: 'calendar', keywords: '年度 历史 对局 列表 annual games', run: () => { location.href = 'annual.html'; }},
        {section: 'nav', id: 'people', label: '打开人物档案', meta: isPublic ? '检索与筛选人物档案' : '检索、筛选与管理人物档案', icon: 'person', keywords: '人物 棋手 档案 people players', run: () => { location.href = 'players.html'; }},
        {section: 'nav', id: 'ratings', label: '打开等级分', meta: '榜单、对比与走势', icon: 'trophy', keywords: '等级分 榜单 排名 对比 走势 ratings ranking', run: () => { location.href = 'ratings.html'; }},
        ...(!isPublic ? [
          {section: 'nav', id: 'review', label: (window.GoViewerReview && window.GoViewerReview.commandLabel) || '核查队列', meta: '连续核查、记录结论与撤销', icon: 'review', keywords: '核查 问题 review issue', run: () => click('btnReview'), element: 'btnReview'},
          {section: 'nav', id: 'history', label: '打开修改历史', meta: '按届次、对局与日期筛选', icon: 'history', keywords: '修改 历史 撤销 history undo', run: () => click('btnHistory'), element: 'btnHistory'},
        ] : []),
        {section: 'nav', id: 'hof', label: '查看冠军榜', meta: '世界大赛冠亚军统计', icon: 'trophy', keywords: '冠军 榜 排名 hof champion', run: () => click('btnHof')},
        {section: 'nav', id: 'roster', label: '查看本届参赛名单', meta: '本届已登记棋手与规模', icon: 'users', keywords: '参赛 名单 棋手 roster players', run: () => click('btnEditionRoster')},
        ...(!isPublic ? [
          {section: 'nav', id: 'entry', label: '新增比赛', meta: '分步录入，草稿不进入正式目录', icon: 'edit', keywords: '新增 比赛 录入 entry', run: () => click('btnEntry'), element: 'btnEntry'},
        ] : []),
        {section: 'view', id: 'table', label: tableOpen() ? '返回对阵图' : '打开对局表格', meta: tableOpen() ? '关闭表格筛选与列表' : '按赛事、届次、轮次筛选对局', icon: tableOpen() ? 'bracket' : 'table', keywords: '对局 表格 列表 table bracket', run: () => click(tableOpen() ? 'btnViewChart' : 'btnViewTable')},
        ...(!document.getElementById('btnViewWiki')?.closest('.view-toggle-group')?.hidden && !document.getElementById('btnViewWiki')?.hidden
          ? [{section: 'view', id: 'presentation', label: isWiki() ? '切换为卡片式对阵' : '切换为紧凑表格式对阵', meta: `当前：${isDraw() ? '抽签展板式' : isWiki() ? '紧凑表格式' : '卡片式'}`, icon: 'bracket', keywords: '卡片 紧凑 呈现 布局 modern wiki', run: () => click(isWiki() ? 'btnViewModern' : 'btnViewWiki')}]
          : []),
        ...(!document.getElementById('btnViewDraw')?.hidden && !isDraw() ? [{section: 'view', id: 'presentation-draw', label: '切换为抽签展板式对阵', meta: '按比赛日与原始签位自下而上展示', icon: 'bracket', keywords: '抽签 展板 签位 draw', run: () => click('btnViewDraw')}] : []),
        ...(!document.getElementById('orientationToggleGroup')?.hidden ? [{section: 'view', id: 'orientation', label: isVertical() ? '切换为横版对阵' : '切换为竖版对阵', meta: `当前：${isVertical() ? '竖版（自上而下）' : '横版（自左向右）'}`, icon: 'bracket', keywords: '横版 竖版 方向 orientation horizontal vertical', run: () => click(isVertical() ? 'btnOrientHorizontal' : 'btnOrientVertical')}] : []),
        ...(!document.getElementById('btnExportBracket')?.hidden ? [{section: 'view', id: 'export', label: '导出对阵图', meta: '导出 PNG 或 SVG', icon: 'download', keywords: '导出 图片 svg png export', run: () => click('btnExportBracket')}] : []),
        {section: 'view', id: 'sidebar-toggle', label: window.GoViewerSidebar?.isCollapsed?.() ? '展开赛事目录' : '收起赛事目录', meta: `${isMac ? '⌘B' : 'Ctrl+B'} · 切换左侧列表显示`, icon: 'sidebar', keywords: '侧栏 目录 折叠 收起 展开 sidebar collapse', run: () => window.GoViewerSidebar?.toggle?.()},
        {section: 'view', id: 'theme-light', label: '切换为浅色外观', meta: themePref() === 'light' ? '当前' : '暖灰浅色', icon: 'sun', keywords: '浅色 主题 外观 theme light', run: () => window.GoViewerTheme?.setPreference('light')},
        {section: 'view', id: 'theme-dark', label: '切换为深色外观', meta: themePref() === 'dark' ? '当前' : '分层炭灰', icon: 'moon', keywords: '深色 主题 外观 theme dark', run: () => window.GoViewerTheme?.setPreference('dark')},
        {section: 'view', id: 'theme-auto', label: '跟随系统外观', meta: themePref() === 'auto' ? '当前' : '随系统明暗自动切换', icon: 'monitor', keywords: '跟随 系统 自动 主题 theme auto', run: () => window.GoViewerTheme?.setPreference('auto')},
        ...densityCommands,
        zebraCommand,
        ...uiFontCommands,
        ...toneCommands,
        ...accentCommands,
        ...presetCommands,
        {
          section: 'view',
          id: 'result-color-toggle',
          label: document.body.dataset.resultColor === 'on' ? '关闭对局配色（恢复素色）' : '开启对局红胜绿负配色',
          meta: document.body.dataset.resultColor === 'on' ? '当前：红胜绿负' : '当前：素色',
          icon: 'palette',
          keywords: '对局 胜负 配色 红绿 素色 颜色 result color',
          run: () => window.GoViewerPrefs?.update?.({resultColor: document.body.dataset.resultColor !== 'on'}),
        },
        {section: 'view', id: 'spoiler-toggle', label: document.body.dataset.spoiler === 'hidden' ? '关闭防剧透模式（显示赛果）' : '开启防剧透模式（隐藏赛果）', meta: '可点击单局单独揭示', icon: 'eye', keywords: '防剧透 剧透 隐藏 赛果 spoiler', run: () => window.GoViewerSpoiler?.toggle?.()},
        ...(!isPublic ? [{section: 'view', id: 'edit-mode', label: editMode() ? '关闭编辑模式' : '开启编辑模式', meta: editMode() ? '退出编辑' : '允许修改资料与棋谱关联', icon: 'edit', keywords: '编辑 模式 edit', run: () => click('btnEditMode'), element: 'btnEditMode'}] : [])
      ];
      return definitions.filter(item => !item.element || canUse(item.element));
    }

    function matchesCommand(item, query) {
      if (!query) return true;
      const haystack = normalize([item.label, item.meta, item.keywords, item.section === 'nav' ? '前往' : '视图'].join(' '));
      return haystack.includes(query);
    }

    function playerScore(player, query) {
      const fields = [player.name_zh, player.name_native, player.name_romanized, player.id].filter(Boolean).map(normalize);
      if (fields.some(value => value === query)) return 0;
      if (fields.some(value => value.startsWith(query))) return 1;
      return 2;
    }

    function collect(query) {
      const q = normalize(query).trim();
      const groups = [];
      const definitions = commandDefinitions().filter(item => matchesCommand(item, q));
      for (const [section, label] of [['nav', '前往'], ['view', '视图与外观']]) {
        const sectionItems = definitions.filter(item => item.section === section).map(item => ({
          kind: 'command', label: item.label, meta: item.meta, icon: item.icon, run: item.run
        }));
        if (sectionItems.length) groups.push({key: section, label, items: sectionItems});
      }

      if (q) {
        const currentPlayers = standalone ? (remoteQuery === q ? remotePlayers : [])
          : ((window.PLAYERS_DATA && window.PLAYERS_DATA.length) ? window.PLAYERS_DATA : playerDirectory);
        const currentAliases = {
          ids: window.PLAYER_ID_ALIASES || aliases.ids || {},
          names: window.PLAYER_NAME_ALIASES || aliases.names || {},
        };
        const matchedPlayers = currentPlayers
          .filter(player => standalone || M.matchesPlayerQuery(player, q, currentAliases))
          .map(player => ({player, score: playerScore(player, q)}))
          .sort((a, b) => a.score - b.score || String(a.player.name_zh || '').localeCompare(String(b.player.name_zh || ''), 'zh-CN'))
          .slice(0, 6)
          .map(({player}) => ({
            kind: 'player',
            label: player.name_zh || player.id,
            meta: [player.name_native && player.name_native !== player.name_zh ? player.name_native : '',
              player.name_romanized && player.name_romanized !== player.name_native ? player.name_romanized : '',
              flags.info(player.nationality).name || ''].filter(Boolean).join(' · '),
            iconHtml: player.nationality ? flags.html({nationality: player.nationality}) : svg('person'),
            run: () => {
              if (standalone) location.href = 'player.html?id=' + encodeURIComponent(player.id);
              else window.showPlayer(player.id);
            }
          }));
        if (matchedPlayers.length) groups.push({key: 'players', label: '棋手', items: matchedPlayers});

        const localEditions = (window.TOURNAMENTS_INDEX || indexList)
          .filter(edition => normalize([edition.tournament_short, edition.tournament_name,
            `${M.editionLabel(edition)}`, edition.edition_number, edition.year, edition.champion,
            edition.runner_up, edition.id].join(' ')).includes(q))
          .sort((a, b) => (b.seq || 0) - (a.seq || 0));
        const seenEditions = new Set();
        const combinedEditions = [];
        for (const list of [remoteQuery === q ? remoteEditions : [], localEditions]) {
          for (const edition of list) {
            if (!edition || !edition.id || seenEditions.has(edition.id)) continue;
            seenEditions.add(edition.id);
            combinedEditions.push(edition);
          }
        }
        const matchedEditions = combinedEditions
          .slice(0, 6)
          .map(edition => ({
            kind: 'edition',
            label: M.editionListTitle(edition),
            meta: `${edition.year} · ${edition.champion ? `冠军 ${edition.champion}` : '冠军待定'}`,
            badge: edition.id === currentEdition() ? '当前' : '',
            icon: 'calendar',
            run: () => {
              if (standalone) location.href = 'tournaments.html?ed=' + encodeURIComponent(edition.id);
              else window.GoViewerNavigate?.loadEdition?.(edition.id);
            }
          }));
        if (matchedEditions.length) groups.push({key: 'editions', label: '赛事', items: matchedEditions});

        const localMatches = currentMatches()
          .filter(({round, match}) => normalize([round.round_name, match.bracket_code,
            matchText(match), M.matchResult(match), M.dateLabel(match.date), match.id,
            match.sgf?.present ? '有棋谱 棋谱' : '', '对局 比赛 match'].join(' ')).includes(q))
          .sort(latestFirst);
        const seenMatchIds = new Set(localMatches.map(({match}) => match.id));
        const extraRemote = (remoteQuery === q ? remoteMatches : [])
          .filter(item => item && item.id && item.category !== 'archive_only' && !seenMatchIds.has(item.id));
        const matchedMatches = [
          ...localMatches.slice(0, 5).map(({round, match}) => ({
            kind: 'match',
            label: `${round.round_name} · ${matchText(match)}`,
            meta: `${M.matchResult(match)} · ${M.dateLabel(match.date)}${match.sgf?.present || match.has_sgf ? ' · 有棋谱' : ''}`,
            icon: 'bracket',
            run: () => window.GoViewerNavigate?.showMatchDetails?.(match)
          })),
          ...extraRemote.slice(0, Math.max(0, 5 - localMatches.length)).map(item => ({
            kind: 'match',
            label: `${item.tournament_short || ''} · ${item.round_name || ''} · ${matchText(item)}`,
            meta: `${M.matchResult(item)} · ${M.dateLabel(item.date)}${item.has_sgf || item.sgf?.present ? ' · 有棋谱' : ''}`,
            icon: 'bracket',
            run: () => {
              if (standalone) location.href = 'tournaments.html?' + new URLSearchParams({ed: item.edition_id, match: item.id, ...(item.has_sgf ? {tab: 'sgf'} : {})});
              else if (window.GoViewerTable?.focusMatch) window.GoViewerTable.focusMatch(item.id, item.edition_id);
              else window.GoViewerNavigate?.focusMatch?.(item.id, item.edition_id);
            }
          })),
        ];
        if (matchedMatches.length) groups.push({key: 'matches', label: '对局', items: matchedMatches});

        const dataClient = window.GoStatsDataClient;
        if (dataClient && (typeof dataClient.search === 'function' || typeof dataClient.catalogSearch === 'function') && remoteQuery !== q) {
          clearTimeout(remoteTimer);
          const token = ++remoteToken;
          remoteTimer = setTimeout(async () => {
            const term = query.trim().slice(0, 40);
            try {
              const reqMatches = typeof dataClient.search === 'function'
                ? dataClient.search({q: term, page: 1, page_size: 6, sort: 'date_desc'})
                : Promise.resolve({items: []});
              const reqPlayers = standalone && typeof dataClient.searchPlayers === 'function'
                ? dataClient.searchPlayers(term, 6)
                : Promise.resolve({items: []});
              const reqCatalog = typeof dataClient.catalogSearch === 'function'
                ? dataClient.catalogSearch(term, 6)
                : Promise.resolve({editions: [], items: []});
              const [matches, players, catalog] = await Promise.allSettled([reqMatches, reqPlayers, reqCatalog]);
              if (token !== remoteToken) return;
              remoteQuery = q;
              remoteMatches = matches.value?.items || [];
              remotePlayers = players.value?.items || [];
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
              if (dialog.open && normalize(input.value).trim() === q) {
                render(input.value);
              }
            } catch (_) {}
          }, 120);
        }
      }

      const studies = currentMatches()
        .filter(({match}) => match.sgf?.present)
        .filter(({round, match}) => !q || normalize([round.round_name, matchText(match), M.dateLabel(match.date),
          match.bracket_code, match.id, '研究 试下 棋谱 study'].join(' ')).includes(q))
        .sort(latestFirst)
        .slice(0, q ? 5 : 4)
        .map(({round, match}) => ({
          kind: 'study',
          label: `进入研究 · ${matchText(match)}`,
          meta: `${round.round_name} · ${M.dateLabel(match.date)} · ${match.sgf.main_line_moves || 0} 手`,
          badge: '试下研究',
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
      const groups = collect(query);
      const order = ['nav', 'players', 'editions', 'matches', 'studies', 'view'];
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
          markup += `<div class="command-option" role="option" id="${item.domId}" tabindex="-1" data-command-index="${index}" aria-selected="false">` +
            `<span class="command-option-icon" aria-hidden="true">${iconHtml(item)}</span>` +
            `<span class="command-option-text"><span class="command-option-label">${text(item.label)}</span>` +
            `${item.meta ? `<span class="command-option-meta">${text(item.meta)}</span>` : ''}</span>` +
            `${item.badge ? `<span class="command-option-badge">${text(item.badge)}</span>` : ''}</div>`;
          index += 1;
        }
        markup += '</div>';
      }
      list.innerHTML = markup || '<div class="command-empty"><strong>没有匹配的命令、棋手或赛事</strong><p>试试姓名、赛事简称、年份，或输入“研究”“待核”“深色”。</p></div>';
      if (count) count.textContent = `${items.length} 项`;
      active = items.length ? 0 : -1;
      setActive(active, false);
    }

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
      render('');
      dialog.showModal();
      requestAnimationFrame(focusInput);
    }

    function execute(item) {
      if (!item || typeof item.run !== 'function') return;
      close(true);
      try { item.run(); } catch (error) { console.error('命令执行失败', error); }
    }

    input.addEventListener('input', () => render(input.value));
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive(active + 1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(active - 1); }
      else if (event.key === 'Home') { event.preventDefault(); setActive(0); }
      else if (event.key === 'End') { event.preventDefault(); setActive(items.length - 1); }
      else if (event.key === 'Enter') {
        event.preventDefault();
        if (active >= 0) execute(items[active]);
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
    trigger.title = `命令菜单（${shortcutLabel}）`;
    trigger.setAttribute('aria-keyshortcuts', isMac ? 'Meta+K' : 'Control+K');
    trigger.addEventListener('click', open);

    registerShortcut('mod+k', () => {
      if (dialog.open) focusInput();
      else open();
    }, {description: '打开命令菜单', dialogId: 'commandDialog'});

    window.GoViewerCommand = {open, close: () => close(true), isOpen: () => dialog.open};
  }

  // 在各子页脚本初始化前挂载统一顶栏与「界面设置」下拉。
  function mountStandaloneHeader() {
    const {standalonePage: active} = document.body.dataset;
    const navItems = [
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
            <span class="ui-settings-label">密度</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="密度">
              <button class="view-toggle-btn" data-density-option="compact" type="button" aria-pressed="true">紧凑</button>
              <button class="view-toggle-btn" data-density-option="standard" type="button" aria-pressed="false">标准</button>
              <button class="view-toggle-btn" data-density-option="comfortable" type="button" aria-pressed="false">宽松</button>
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
            <span class="ui-settings-label">界面字体</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="界面字体">
              <button class="view-toggle-btn" data-ui-font-option="sans" type="button" aria-pressed="true" title="全站默认使用思源黑体">思源黑体</button>
              <button class="view-toggle-btn" data-ui-font-option="serif" type="button" aria-pressed="false" title="全站使用思源宋体">思源宋体</button>
              <button class="view-toggle-btn" data-ui-font-option="kai" type="button" aria-pressed="false" title="全站使用霞鹜文楷">霞鹜文楷</button>
            </div>
          </div>
          <div class="ui-settings-row">
            <span class="ui-settings-label">主色</span>
            <div class="ui-settings-accents" role="group" aria-label="主色">
              <button class="ui-accent-dot" data-accent-option="indigo" type="button" aria-label="黛蓝" aria-pressed="true" title="黛蓝"></button>
              <button class="ui-accent-dot" data-accent-option="blue" type="button" aria-label="群青" aria-pressed="false" title="群青"></button>
              <button class="ui-accent-dot" data-accent-option="sky" type="button" aria-label="天青" aria-pressed="false" title="天青"></button>
              <button class="ui-accent-dot" data-accent-option="teal" type="button" aria-label="松石" aria-pressed="false" title="松石"></button>
              <button class="ui-accent-dot" data-accent-option="violet" type="button" aria-label="紫棠" aria-pressed="false" title="紫棠"></button>
              <button class="ui-accent-dot" data-accent-option="plum" type="button" aria-label="梅绛" aria-pressed="false" title="梅绛"></button>
              <button class="ui-accent-dot" data-accent-option="amber" type="button" aria-label="榧木" aria-pressed="false" title="榧木"></button>
              <button class="ui-accent-dot" data-accent-option="ink" type="button" aria-label="水墨" aria-pressed="false" title="水墨"></button>
            </div>
          </div>
          <div class="ui-settings-row">
            <span class="ui-settings-label">对局配色</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="对局配色">
              <button class="view-toggle-btn" data-result-color-option="off" type="button" aria-pressed="true" title="对局列表与对阵图默认使用素色，仅以字重区分胜者">素色</button>
              <button class="view-toggle-btn" data-result-color-option="on" type="button" aria-pressed="false" title="对局列表与对阵图以红胜绿负标示">红绿</button>
            </div>
          </div>
          <div class="ui-settings-row">
            <span class="ui-settings-label">表格底色</span>
            <div class="view-toggle-group ui-settings-group" role="group" aria-label="表格底色">
              <button class="view-toggle-btn" data-table-zebra-option="on" type="button" aria-pressed="true" title="启用奇偶双色交错底色，便于横向核对长行">交错</button>
              <button class="view-toggle-btn" data-table-zebra-option="off" type="button" aria-pressed="false" title="使用统一纯白或纯黑底色">纯色</button>
            </div>
          </div>
          <details class="ui-settings-advanced" id="uiSettingsAdvanced">
            <summary class="ui-settings-advanced-summary">更多设置</summary>
            <div class="ui-settings-advanced-body">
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
              <div class="ui-settings-row ui-settings-row--width">
                <label class="ui-settings-label" for="rngUiWidth">横向宽度</label>
                <div class="ui-settings-slider-wrap">
                  <input class="ui-settings-range" id="rngUiWidth" data-ui-width-range type="range" min="60" max="100" step="1" value="70" aria-label="横向宽度">
                  <span class="ui-settings-value" id="valUiWidth" data-ui-width-value>默认</span>
                  <button class="btn btn-sm ui-settings-reset" id="btnUiWidthReset" data-ui-width-reset type="button" title="恢复默认宽度" disabled>重置</button>
                </div>
              </div>
              <div class="ui-settings-row">
                <span class="ui-settings-label">棋盘</span>
                <div class="view-toggle-group ui-settings-group" role="group" aria-label="棋盘">
                  <button class="view-toggle-btn" data-board-option="wood" type="button" aria-pressed="true">木纹</button>
                  <button class="view-toggle-btn" data-board-option="plain" type="button" aria-pressed="false">素色</button>
                  <button class="view-toggle-btn" data-board-option="contrast" type="button" aria-pressed="false">高对比</button>
                </div>
              </div>
              <div class="ui-settings-row">
                <label class="ui-settings-check"><input type="checkbox" data-export-light-toggle> <span>导出始终浅色</span></label>
              </div>
            </div>
          </details>
        </div>
      </details>`;
    const header = document.createElement('header');
    header.className = 'app-header app-header--standalone';
    header.innerHTML = `
      <a class="header-brand header-brand-link" href="index.html">
        <div class="logo-badge" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M7 4v24M16 4v24M25 4v24M4 7h24M4 16h24M4 25h24" stroke="currentColor" opacity=".25"/><circle cx="16" cy="16" r="6" fill="currentColor"/><circle cx="25" cy="7" r="4" fill="var(--bg-secondary)" stroke="currentColor"/></svg></div>
        <div class="title-group"><span class="brand-title">经纬·WeiqiStats</span></div>
      </a>
      <nav class="global-nav" aria-label="全局导航">${navHtml}</nav>
      <div class="header-actions">
        <button class="command-trigger" id="btnCommand" type="button" aria-label="打开命令菜单" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" title="打开命令菜单（${shortcutLabel}）">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 7 4 12l5 5M15 7l5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span class="command-trigger-label">搜索</span>
          <kbd class="command-trigger-kbd">${shortcutLabel}</kbd>
        </button>
        <button type="button" class="btn btn-sm spoiler-toggle-btn" id="btnSpoilerToggle" aria-pressed="false" title="开启后隐藏胜负赛果，点击单局可单独揭示">防剧透</button>
        <button type="button" class="btn btn-sm" id="btnExpandAll" data-expand-all hidden>展开全部</button>
        ${settingsMenuHtml}
      </div>`;
    document.body.insertBefore(header, document.body.firstChild);
  }

  function initUiSettingsMenu() {
    const menu = document.getElementById('uiSettingsMenu');
    const panel = menu?.querySelector('.ui-settings-panel');
    if (panel && window.GoViewerFlags && !panel.querySelector('[data-flag-basis]')) {
      panel.insertAdjacentHTML('afterbegin', `
        <div class="ui-settings-row">
          <span class="ui-settings-label">棋手旗帜</span>
          <div class="view-toggle-group ui-settings-group" role="group" aria-label="棋手旗帜">
            <button class="view-toggle-btn" type="button" data-flag-basis="association" title="按当时棋院显示，缺少棋院时使用国籍">棋院</button>
            <button class="view-toggle-btn" type="button" data-flag-basis="nationality">国籍</button>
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
    if (panel && window.GoViewerFlags && !panel.querySelector('[data-opp-region-basis]')) {
      panel.querySelector('[data-flag-basis]')?.closest('.ui-settings-row').insertAdjacentHTML('afterend', `
        <div class="ui-settings-row">
          <span class="ui-settings-label">对手地区统计</span>
          <div class="view-toggle-group ui-settings-group" role="group" aria-label="对手地区统计">
            <button class="view-toggle-btn" type="button" data-opp-region-basis="association" title="按对局当时所属棋院归类；不确定时用国籍">棋院</button>
            <button class="view-toggle-btn" type="button" data-opp-region-basis="nationality">国籍</button>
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
    if (panel && !panel.querySelector('[data-current-rank-pref]')) {
      panel.querySelector('[data-export-light-toggle]').closest('.ui-settings-row').insertAdjacentHTML('beforebegin', `
        <div class="ui-rank-settings">
          <label class="ui-settings-check" title="对局优先显示赛时段位，未载时回退当前段位"><input type="checkbox" data-current-rank-pref="enabled">显示段位</label>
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
    document.addEventListener('click', event => {
      if (menu.open && !menu.contains(event.target)) {
        menu.open = false;
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.open) return;
      menu.open = false;
      if (summary) summary.focus();
    });
  }

  if (document.body?.dataset.standalonePage) {
    mountStandaloneHeader();
  }

  function initExpandAll(button) {
    const content = button.closest('dialog') || document.querySelector('main');
    if (!content) return;
    if (content.id) button.setAttribute('aria-controls', content.id);
    const isVisible = entry => {
      const control = entry.matches('details') ? entry.querySelector('summary') : entry;
      return control?.getClientRects().length && getComputedStyle(control).visibility === 'visible'
        && !entry.parentElement.closest('details:not([open])');
    };
    const entries = () => [...content.querySelectorAll('[data-expand-entry]')].filter(isVisible);
    const isClosed = entry => entry.matches('details:not([open]), [aria-expanded="false"]:not(:disabled)');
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
      button.toggleAttribute('hidden', visible.length === 0);
      button.disabled = !visible.some(isClosed);
    };
    let frame = 0;
    const scheduleSync = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {frame = 0; sync();});
    };
    new MutationObserver(scheduleSync).observe(content, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded', 'open', 'hidden']
    });
    window.addEventListener('resize', scheduleSync);
    button.addEventListener('click', () => {
      const batches = new Map();
      for (const entry of entries().filter(isClosed)) {
        if (entry.matches('details')) continue;
        const batch = entry.closest('[data-expand-batch]');
        if (!batch) { entry.click(); continue; }
        if (!batches.has(batch)) batches.set(batch, []);
        batches.get(batch).push(entry);
      }
      for (const [batch, controls] of batches) {
        batch.dispatchEvent(new CustomEvent('go:expand-all', {detail: controls}));
      }
      openDetails(content);
      sync();
    });
    sync();
  }

  /* ---------------------------------------------------------
     全站防剧透模式：隐藏胜负结果，支持点击单局/卡片单独揭示，
     并在存储受限场景通过 URL ?spoiler=1 在站内导航间安全透传。
     --------------------------------------------------------- */
  const SPOILER_KEY = 'go_viewer_spoiler_v1';
  let spoilerMemoryHidden = (document.body && document.body.dataset && document.body.dataset.spoiler === 'hidden') || false;

  function canUseStorage() {
    try {
      const k = '__go_spoiler_probe__';
      localStorage.setItem(k, '1');
      localStorage.removeItem(k);
      return true;
    } catch (_) {
      return false;
    }
  }

  function syncSpoilerLinks(hidden) {
    if (canUseStorage()) return;
    document.querySelectorAll('.app-header--standalone .global-nav a[href], .app-header--standalone .header-brand-link[href]').forEach(link => {
      try {
        const url = new URL(link.getAttribute('href'), location.href);
        if (hidden) url.searchParams.set('spoiler', '1');
        else url.searchParams.delete('spoiler');
        link.setAttribute('href', url.pathname.split('/').pop() + url.search + url.hash);
      } catch (_) {}
    });
  }

  function syncSpoilerButton(hidden) {
    const btn = document.getElementById('btnSpoilerToggle');
    if (!btn) return;
    btn.classList.toggle('is-active', hidden);
    btn.setAttribute('aria-pressed', String(hidden));
    btn.textContent = hidden ? '已防剧透' : '防剧透';
    btn.title = hidden ? '防剧透已开启：点击关闭并显示全部赛果' : '开启后隐藏胜负赛果，点击单局可单独揭示';
  }

  function setSpoilerHidden(hidden, persist = true) {
    const next = Boolean(hidden);
    spoilerMemoryHidden = next;
    if (document.body) {
      document.body.dataset.spoiler = next ? 'hidden' : 'visible';
      if (!next) {
        document.querySelectorAll('.spoiler-revealed').forEach(el => el.classList.remove('spoiler-revealed'));
      }
    }
    if (persist) {
      try { localStorage.setItem(SPOILER_KEY, next ? 'hidden' : 'visible'); } catch (_) {}
      const url = new URL(location.href);
      if (url.searchParams.has('spoiler') || !canUseStorage()) {
        url.searchParams.set('spoiler', next ? '1' : '0');
        try { history.replaceState(history.state, '', url); } catch (_) {}
      }
    }
    syncSpoilerButton(next);
    syncSpoilerLinks(next);
    try {
      window.dispatchEvent(new CustomEvent('go:spoiler-changed', {detail: {hidden: next}}));
    } catch (_) {}
    return next;
  }

  window.GoViewerSpoiler = {
    isHidden: () => spoilerMemoryHidden,
    setHidden: setSpoilerHidden,
    toggle: () => setSpoilerHidden(!spoilerMemoryHidden, true)
  };

  function initSpoiler() {
    let initial = spoilerMemoryHidden;
    try {
      const q = new URLSearchParams(location.search).get('spoiler');
      if (q === '1' || q === 'hidden') initial = true;
      else if (q === '0' || q === 'visible') initial = false;
      else if (localStorage.getItem(SPOILER_KEY) === 'hidden') initial = true;
    } catch (_) {}
    setSpoilerHidden(initial, false);

    const btn = document.getElementById('btnSpoilerToggle');
    if (btn) btn.addEventListener('click', () => window.GoViewerSpoiler.toggle());

    window.addEventListener('storage', event => {
      if (event.key === SPOILER_KEY) {
        setSpoilerHidden(event.newValue === 'hidden', false);
      }
    });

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
      if (!spoilerMemoryHidden || !(event.target instanceof Element)) return;
      const el = event.target.closest('[title]');
      if (!el) return;
      if (el.closest('.spoiler-revealed')) return;
      const maskedHost = el.closest(
        '.career-matrix td, .wiki-r1-score, .wiki-score-td, .wiki-match-table, .match-card, .finals-container, ' +
        '.draw-winner-box, .player-recent-form, .h2h-recent-form, .player-games-result, .annual-result-cell, ' +
        '.main-list-match, #matchesTableBody td:nth-child(6), .h2h-games-table td:is([data-label="胜者"], [data-label="赛果"]), .podium-box, .sgf-result-value'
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
      if (!spoilerMemoryHidden || !(event.target instanceof Element)) return;
      const source = event.target;

      // 放行棋谱链接与定位链接，保证防剧透下可直接打开棋谱复盘
      if (source.closest('.player-games-sgf-btn, a[data-sgf-link="1"], .table-sgf, .table-locate')) return;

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
      const control = source.closest('a, button, input, select');
      const score = source.closest(
        '.wiki-score-td, .wiki-r1-score, .team-lineup-result, .player-outcome, .match-status-pill, .series-outcomes, ' +
        '.series-game-winner, .series-game-result, .finals-score, .finals-champion, .draw-winner-result, ' +
        '.main-list-method, #matchesTableBody td:nth-child(6), .annual-result-cell, ' +
        '.h2h-games-table td:is([data-label="胜者"], [data-label="赛果"]), ' +
        '.sgf-result-value, .sgf-meta-result, .sgf-result-comparison'
      );
      const target = score
        ? score.closest('.wiki-match-table, .wiki-r1-row, .team-lineup-game, .match-card, .series-game-row, .finals-container, .wiki-finals-node, .draw-winner-box, .main-list-match, tr[data-table-match], tr[data-annual-match], .h2h-games-table tr, .sgf-head-main, .sgf-meta-grid') || score
        : source.closest('.player-games-result, .player-games-summary, #playerCareerStats [data-kpi], #playerCareerTitles, #playerCareerAnalytics, .h2h-bar, .h2h-score, .h2h-special, .h2h-colors');
      if (!target || control) return;
      event.preventDefault();
      event.stopPropagation();
      target.classList.toggle('spoiler-revealed');
      if (target.classList.contains('spoiler-revealed')) restoreTitles(target);
    }, true);
  }

  function init() {
    initUiSettingsMenu();
    document.querySelectorAll('[data-expand-all]').forEach(initExpandAll);
    initSidebar();
    initSpoiler();
    initCommands();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
