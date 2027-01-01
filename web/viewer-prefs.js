/* 统一外观偏好与命名预设状态模块（P5）：
 * - 单一持久化键 go_viewer_prefs_v2（首次读取自动从 8 个旧键一次性迁移，并镜像回写旧键以兼容既有测试与组件）。
 * - 管理 preset / theme / style / density / fontScale / width / accent / board / spoiler / exportLight / bracket / sidebar。
 * - 支持browser全局变量 window.GoViewerPrefs 与 Node 单元测试 require()。
 */
(function (rootScope) {
  'use strict';

  const PREFS_KEY = 'go_viewer_prefs_v2';
  const LEGACY_KEYS = {
    theme: 'go_viewer_theme_v1',
    style: 'go_viewer_ui_style_v1',
    width: 'go_viewer_ui_width_v1',
    spoiler: 'go_viewer_spoiler_v1',
    presentation: 'go_bracket_presentation_v1',
    orientation: 'go_bracket_orientation_v1',
    sidebarWidth: 'go_sidebar_width_v1',
    sidebarCollapsed: 'go_sidebar_collapsed_v1',
    legacyMode: 'go_bracket_view_mode_v2',
  };

  const VALID_THEMES = ['light', 'dark', 'auto'];
  const VALID_STYLES = ['archive', 'traditional', 'modern'];
  const DENSITY_LABELS = {compact: '紧凑', standard: '标准', comfortable: '宽松'};
  const VALID_DENSITIES = Object.keys(DENSITY_LABELS);
  const VALID_UI_FONTS = ['sans', 'serif', 'kai'];
  const VALID_TITLE_FONTS = ['inherit', 'serif', 'kai', 'sans'];
  const VALID_TONES = ['paper', 'snow', 'neutral', 'celadon', 'parchment'];
  const VALID_ACCENTS = ['seal', 'indigo', 'blue', 'sky', 'teal', 'violet', 'plum', 'amber', 'ink'];
  // 配色只组合现有纸面、主色和顶栏，独立于场景预设与对局胜负色。
  const PALETTES = {
    seal: {label: '朱印', tone: 'paper', accent: 'seal', mast: 'paper'},
    blue: {label: '米蓝', tone: 'paper', accent: 'blue', mast: 'paper'},
    jade: {label: '松青', tone: 'celadon', accent: 'teal', mast: 'paper'},
    mono: {label: '黑白', tone: 'neutral', accent: 'ink', mast: 'paper'},
    washi: {label: '宣纸', tone: 'parchment', accent: 'amber', mast: 'paper'},
    indigo: {label: '黛蓝', tone: 'paper', accent: 'indigo', mast: 'indigo'},
    obsidian: {label: '玄金', tone: 'snow', accent: 'ink', mast: 'obsidian'},
  };
  const VALID_BOARDS = ['wood', 'plain', 'contrast'];
  const VALID_SPOILERS = ['visible', 'hidden'];
  const VALID_PRESENTATIONS = ['table', 'cards', 'board'];
  const VALID_ORIENTATIONS = ['horizontal', 'vertical'];
  const MIN_WIDTH = 40;
  const MAX_WIDTH = 100;
  const MIN_SCALE = 0.9;
  const MAX_SCALE = 1.25;

  const PRESETS = {
    archive: {
      label: '档案',
      theme: 'light',
      style: 'archive',
      density: 'compact',
      width: null,
      fontScale: 1,
      board: 'wood',
      exportLight: false,
    },
    reading: {
      label: '阅读',
      theme: 'auto',
      style: 'archive',
      density: 'standard',
      width: null,
      fontScale: 1,
      board: 'wood',
      exportLight: false,
    },
    present: {
      label: '演示',
      theme: 'dark',
      style: 'archive',
      density: 'comfortable',
      width: 100,
      fontScale: 1.15,
      board: 'contrast',
      exportLight: false,
      bracketPresentation: 'board',
    },
    spoiler: {
      label: '观赛',
      overlay: true,
      spoiler: 'hidden',
    },
    print: {
      label: '打印',
      theme: 'light',
      style: 'archive',
      density: 'compact',
      width: 100,
      fontScale: 1,
      board: 'plain',
      exportLight: true,
    },
  };

  function defaultPrefs() {
    return {
      preset: 'archive',
      theme: 'light',
      style: 'archive',
      density: 'compact',
      tableZebra: true,
      fontScale: 1,
      uiFont: 'sans',
      titleFont: 'serif',
      tone: PALETTES.blue.tone,
      width: null,
      accent: PALETTES.blue.accent,
      mast: PALETTES.blue.mast,
      board: 'wood',
      resultColor: false,
      playerRecordMode: 'compare',
      cwaRatingLabels: false,
      currentRank: {enabled: true, profiles: true, events: true, games: false},
      spoiler: 'visible',
      exportLight: false,
      bracket: {presentation: 'table', orientation: 'horizontal'},
      sidebar: {width: 17.25, collapsed: false},
    };
  }

  function normalizePresentation(value, fallback) {
    if (value === 'wiki' || value === 'table') return 'table';
    if (value === 'modern' || value === 'cards') return 'cards';
    if (value === 'draw' || value === 'board') return 'board';
    return VALID_PRESENTATIONS.includes(fallback) ? fallback : 'table';
  }

  function toViewModeAttr(presentation) {
    if (presentation === 'cards' || presentation === 'modern') return 'modern';
    if (presentation === 'board' || presentation === 'draw') return 'draw';
    return 'wiki';
  }

  function normalizeWidth(value) {
    if (value === null || value === undefined || value === '' || value === 'auto' || value === 'default') return null;
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return null;
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n));
  }

  function normalizeFontScale(value) {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return 1;
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
    return Math.round(clamped * 100) / 100;
  }

  function normalizeSidebarWidth(value) {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return 17.25;
    return Math.min(26, Math.max(13, Math.round(n * 100) / 100));
  }

  function sanitizePrefs(raw) {
    const base = defaultPrefs();
    const src = raw && typeof raw === 'object' ? raw : {};
    if (src.preset === 'custom' || Object.prototype.hasOwnProperty.call(PRESETS, src.preset)) {
      base.preset = src.preset;
    }
    if (VALID_THEMES.includes(src.theme)) base.theme = src.theme;
    if (VALID_STYLES.includes(src.style) && !VALID_DENSITIES.includes(src.density)) {
      base.density = src.style === 'modern' ? 'standard' : 'compact';
    }
    base.style = 'archive';
    if (VALID_DENSITIES.includes(src.density)) base.density = src.density;
    if (src.tableZebra !== undefined) base.tableZebra = Boolean(src.tableZebra);
    if (src.fontScale !== undefined) base.fontScale = normalizeFontScale(src.fontScale);
    if (VALID_UI_FONTS.includes(src.uiFont)) base.uiFont = src.uiFont;
    if (VALID_TITLE_FONTS.includes(src.titleFont)) base.titleFont = src.titleFont;
    if (VALID_TONES.includes(src.tone)) base.tone = src.tone;
    if (src.width !== undefined) base.width = normalizeWidth(src.width);
    if (VALID_ACCENTS.includes(src.accent)) base.accent = src.accent;
    if (src.mast === 'indigo' || src.mast === 'obsidian') base.mast = src.mast;
    if (VALID_BOARDS.includes(src.board)) base.board = src.board;
    if (src.resultColor !== undefined) base.resultColor = Boolean(src.resultColor);
    if (['compare', 'all', 'formal'].includes(src.playerRecordMode)) base.playerRecordMode = src.playerRecordMode;
    base.cwaRatingLabels = src.cwaRatingLabels === true;
    for (const key of Object.keys(base.currentRank)) {
      if (typeof src.currentRank?.[key] === 'boolean') base.currentRank[key] = src.currentRank[key];
    }
    if (VALID_SPOILERS.includes(src.spoiler)) base.spoiler = src.spoiler;
    base.exportLight = Boolean(src.exportLight);
    if (src.bracket && typeof src.bracket === 'object') {
      base.bracket.presentation = normalizePresentation(src.bracket.presentation, base.bracket.presentation);
      if (VALID_ORIENTATIONS.includes(src.bracket.orientation)) base.bracket.orientation = src.bracket.orientation;
    }
    if (src.sidebar && typeof src.sidebar === 'object') {
      base.sidebar.width = normalizeSidebarWidth(src.sidebar.width);
      base.sidebar.collapsed = Boolean(src.sidebar.collapsed);
    }
    return base;
  }

  function migrateFromLegacy(storage) {
    const base = defaultPrefs();
    if (!storage) return base;
    let hasAnyLegacy = false;
    try {
      const legacyMode = storage.getItem(LEGACY_KEYS.legacyMode);
      const t = storage.getItem(LEGACY_KEYS.theme);
      if (VALID_THEMES.includes(t)) { base.theme = t; hasAnyLegacy = true; }
      else if (legacyMode === 'modern') { base.theme = 'dark'; hasAnyLegacy = true; }

      const s = storage.getItem(LEGACY_KEYS.style);
      let migratedFromModern = false;
      if (s === 'modern' || s === 'traditional') {
        base.density = s === 'modern' ? 'standard' : 'compact';
        migratedFromModern = s === 'modern';
        hasAnyLegacy = true;
      }

      const w = normalizeWidth(storage.getItem(LEGACY_KEYS.width));
      if (w !== null) { base.width = w; hasAnyLegacy = true; }

      const sp = storage.getItem(LEGACY_KEYS.spoiler);
      if (VALID_SPOILERS.includes(sp)) { base.spoiler = sp; hasAnyLegacy = true; }

      const pres = storage.getItem(LEGACY_KEYS.presentation);
      if (pres) { base.bracket.presentation = normalizePresentation(pres, 'table'); hasAnyLegacy = true; }
      else if (legacyMode === 'modern') { base.bracket.presentation = 'cards'; hasAnyLegacy = true; }

      const ori = storage.getItem(LEGACY_KEYS.orientation);
      if (VALID_ORIENTATIONS.includes(ori)) { base.bracket.orientation = ori; hasAnyLegacy = true; }

      const sw = storage.getItem(LEGACY_KEYS.sidebarWidth);
      if (sw !== null && sw !== '') { base.sidebar.width = normalizeSidebarWidth(sw); hasAnyLegacy = true; }

      const sc = storage.getItem(LEGACY_KEYS.sidebarCollapsed);
      if (sc === '1' || sc === '0') { base.sidebar.collapsed = sc === '1'; hasAnyLegacy = true; }

      if (hasAnyLegacy && migratedFromModern) {
        base.preset = base.theme === 'auto' && base.width === null ? 'reading' : 'custom';
      } else if (hasAnyLegacy && (base.theme !== 'light' || base.width !== null)) {
        base.preset = 'custom';
      }
    } catch (_) {}
    return base;
  }

  function applyUrlOverrides(prefs, search) {
    const out = sanitizePrefs(prefs);
    let params;
    try {
      params = new URLSearchParams(search || '');
    } catch (_) {
      return out;
    }
    const qPreset = params.get('preset');
    if (qPreset && Object.prototype.hasOwnProperty.call(PRESETS, qPreset)) {
      const def = PRESETS[qPreset];
      if (def.overlay) {
        if (def.spoiler) out.spoiler = def.spoiler;
      } else {
        out.preset = qPreset;
        if (def.theme) out.theme = def.theme;
        if (def.style) out.style = def.style;
        if (def.density) out.density = def.density;
        out.width = def.width !== undefined ? def.width : null;
        if (def.fontScale !== undefined) out.fontScale = def.fontScale;
        if (def.board) out.board = def.board;
        if (def.exportLight !== undefined) out.exportLight = def.exportLight;
        if (def.bracketPresentation) out.bracket.presentation = def.bracketPresentation;
      }
    }
    const qTheme = params.get('theme');
    if (VALID_THEMES.includes(qTheme)) out.theme = qTheme;
    const qStyle = params.get('style');
    if (VALID_STYLES.includes(qStyle)) {
      if ((qStyle === 'modern' || qStyle === 'traditional') && !params.has('density') && !params.has('preset')) {
        out.density = qStyle === 'modern' ? 'standard' : 'compact';
      }
    }
    const qDensity = params.get('density');
    if (VALID_DENSITIES.includes(qDensity)) out.density = qDensity;
    const qZebra = params.get('zebra');
    if (qZebra === '0' || qZebra === 'off' || qZebra === 'false') out.tableZebra = false;
    else if (qZebra === '1' || qZebra === 'on' || qZebra === 'true') out.tableZebra = true;
    const qScale = params.get('fontScale');
    if (qScale !== null) out.fontScale = normalizeFontScale(qScale);
    const qUiFont = params.get('uiFont');
    if (VALID_UI_FONTS.includes(qUiFont)) out.uiFont = qUiFont;
    const qTitleFont = params.get('titleFont');
    if (VALID_TITLE_FONTS.includes(qTitleFont)) out.titleFont = qTitleFont;
    const qTone = params.get('tone');
    if (VALID_TONES.includes(qTone)) out.tone = qTone;
    const qWidth = params.get('width');
    if (qWidth === 'auto' || qWidth === 'default') out.width = null;
    else if (qWidth !== null) {
      const parsed = normalizeWidth(qWidth);
      if (parsed !== null) out.width = parsed;
    }
    const qAccent = params.get('accent');
    if (VALID_ACCENTS.includes(qAccent)) out.accent = qAccent;
    const qBoard = params.get('board');
    if (VALID_BOARDS.includes(qBoard)) out.board = qBoard;
    const qResultColor = params.get('resultColor');
    if (qResultColor === '0' || qResultColor === 'off' || qResultColor === 'false') out.resultColor = false;
    else if (qResultColor === '1' || qResultColor === 'on' || qResultColor === 'true') out.resultColor = true;
    const qSpoiler = params.get('spoiler');
    if (qSpoiler === '1' || qSpoiler === 'hidden') out.spoiler = 'hidden';
    else if (qSpoiler === '0' || qSpoiler === 'visible') out.spoiler = 'visible';
    const qMode = params.get('mode');
    if (qMode) out.bracket.presentation = normalizePresentation(qMode, out.bracket.presentation);
    const qOrient = params.get('orient');
    if (VALID_ORIENTATIONS.includes(qOrient)) out.bracket.orientation = qOrient;
    return out;
  }

  function loadStoredPrefs(storage) {
    if (!storage) return defaultPrefs();
    try {
      const raw = storage.getItem(PREFS_KEY);
      if (raw) {
        const stored = JSON.parse(raw);
        // 仅迁移旧版自动保存的默认组合。新版手动选回黛蓝时已有 mast 标记。
        if (stored?.mast === undefined && stored?.tone === 'paper' && stored?.accent === 'indigo') {
          stored.accent = PALETTES.blue.accent;
        }
        return sanitizePrefs(stored);
      }
    } catch (_) {}
    const migrated = migrateFromLegacy(storage);
    try {
      storage.setItem(PREFS_KEY, JSON.stringify(migrated));
    } catch (_) {}
    return migrated;
  }

  function saveStoredPrefs(storage, prefs) {
    if (!storage) return;
    const clean = sanitizePrefs(prefs);
    try {
      storage.setItem(PREFS_KEY, JSON.stringify(clean));
      storage.setItem(LEGACY_KEYS.theme, clean.theme);
      storage.setItem(LEGACY_KEYS.style, clean.density === 'compact' ? 'traditional' : 'modern');
      if (clean.width !== null) storage.setItem(LEGACY_KEYS.width, String(clean.width));
      else storage.removeItem(LEGACY_KEYS.width);
      storage.setItem(LEGACY_KEYS.spoiler, clean.spoiler);
    } catch (_) {}
  }

  const api = {
    PREFS_KEY,
    LEGACY_KEYS,
    PRESETS,
    PALETTES,
    VALID_THEMES,
    VALID_STYLES,
    VALID_DENSITIES,
    VALID_UI_FONTS,
    VALID_TITLE_FONTS,
    VALID_TONES,
    VALID_ACCENTS,
    VALID_BOARDS,
    defaultPrefs,
    sanitizePrefs,
    migrateFromLegacy,
    applyUrlOverrides,
    normalizePresentation,
    toViewModeAttr,
    normalizeWidth,
    normalizeFontScale,
    loadStoredPrefs,
    saveStoredPrefs,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  function browserStorage() {
    try { return window.localStorage; } catch (_) { return null; }
  }
  let current = loadStoredPrefs(browserStorage());
  current = applyUrlOverrides(current, window.location.search);
  let currentRoot = null;
  let listenersBound = false;

  function resolveTheme(pref) {
    if (pref === 'dark') return 'dark';
    if (pref === 'light') return 'light';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyDom(prefs) {
    const root = document.documentElement;
    const body = document.body;
    const resolved = resolveTheme(prefs.theme);
    if (root) {
      root.dataset.themePref = prefs.theme;
      root.dataset.uiStyle = 'archive';
      root.dataset.density = prefs.density;
      root.dataset.tableZebra = prefs.tableZebra ? 'on' : 'off';
      root.dataset.uiFont = prefs.uiFont;
      root.dataset.titleFont = prefs.titleFont;
      root.dataset.tone = prefs.tone;
      root.dataset.accent = prefs.accent;
      root.dataset.mast = prefs.mast;
      root.dataset.board = prefs.board;
      root.dataset.resultColor = prefs.resultColor ? 'on' : 'off';
      root.toggleAttribute('data-cwa-rating-labels', prefs.cwaRatingLabels);
      for (const scope of ['profiles', 'events', 'games']) {
        root.toggleAttribute('data-rank-' + scope, prefs.currentRank.enabled && prefs.currentRank[scope]);
      }
      root.dataset.preset = prefs.preset;
      root.style.setProperty('--ui-font-scale', String(prefs.fontScale));
      if (prefs.width !== null) {
        root.dataset.uiWidth = String(prefs.width);
        root.style.setProperty('--ui-content-width', `${prefs.width}%`);
        root.style.setProperty('--ui-content-vw', `${prefs.width}vw`);
        root.style.setProperty('--ui-width-scale', String(prefs.width / 100));
      } else {
        delete root.dataset.uiWidth;
        root.style.removeProperty('--ui-content-width');
        root.style.removeProperty('--ui-content-vw');
        root.style.removeProperty('--ui-width-scale');
      }
    }
    if (body) {
      body.dataset.themePref = prefs.theme;
      body.dataset.theme = resolved;
      body.style.colorScheme = resolved;
      body.dataset.uiStyle = 'archive';
      body.dataset.density = prefs.density;
      body.dataset.tableZebra = prefs.tableZebra ? 'on' : 'off';
      body.dataset.uiFont = prefs.uiFont;
      body.dataset.titleFont = prefs.titleFont;
      body.dataset.tone = prefs.tone;
      body.dataset.accent = prefs.accent;
      body.dataset.mast = prefs.mast;
      body.dataset.board = prefs.board;
      body.dataset.resultColor = prefs.resultColor ? 'on' : 'off';
      body.dataset.preset = prefs.preset;
      body.dataset.spoiler = prefs.spoiler;
    }
    return {prefs, resolved};
  }

  function syncControls(root) {
    const target = root || currentRoot || document;
    if (!target || !target.querySelectorAll) return;

    target.querySelectorAll('[data-preset-option]').forEach(btn => {
      const key = btn.dataset.presetOption;
      const active = key === 'spoiler' ? current.spoiler === 'hidden' : current.preset === key;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    const densityLabel = DENSITY_LABELS[current.density];
    target.querySelectorAll('[data-player-record-mode]').forEach(btn => {
      const active = btn.dataset.playerRecordMode === current.playerRecordMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    target.querySelectorAll('[data-density-range]').forEach(input => {
      input.value = String(VALID_DENSITIES.indexOf(current.density));
      input.setAttribute('aria-valuetext', densityLabel);
    });
    target.querySelectorAll('[data-density-value]').forEach(el => {
      el.textContent = densityLabel;
    });
    target.querySelectorAll('[data-table-zebra-option]').forEach(btn => {
      const active = (btn.dataset.tableZebraOption !== 'off') === Boolean(current.tableZebra);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    target.querySelectorAll('[data-ui-font-option]').forEach(btn => {
      const active = btn.dataset.uiFontOption === current.uiFont;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    target.querySelectorAll('[data-title-font-option]').forEach(btn => {
      const active = btn.dataset.titleFontOption === current.titleFont;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    target.querySelectorAll('[data-palette-option]').forEach(btn => {
      const p = PALETTES[btn.dataset.paletteOption];
      btn.setAttribute('aria-pressed', String(p.tone === current.tone && p.accent === current.accent && p.mast === current.mast));
    });
    target.querySelectorAll('[data-tone-option]').forEach(btn => {
      const active = btn.dataset.toneOption === current.tone;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    target.querySelectorAll('[data-board-option]').forEach(btn => {
      const active = btn.dataset.boardOption === current.board;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    target.querySelectorAll('[data-result-color-option]').forEach(btn => {
      const active = (btn.dataset.resultColorOption !== 'off') === Boolean(current.resultColor);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    target.querySelectorAll('[data-cwa-labels]').forEach(btn => {
      const active = (btn.dataset.cwaLabels === 'on') === current.cwaRatingLabels;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    const pct = Math.round(current.fontScale * 100);
    target.querySelectorAll('[data-font-scale-range]').forEach(input => {
      input.value = String(pct);
      input.setAttribute('aria-valuetext', `${pct}%`);
    });
    target.querySelectorAll('[data-font-scale-value]').forEach(el => {
      el.textContent = `${pct}%`;
    });
    target.querySelectorAll('[data-font-scale-reset]').forEach(btn => {
      btn.disabled = pct === 100;
    });
    target.querySelectorAll('[data-export-light-toggle]').forEach(cb => {
      cb.checked = Boolean(current.exportLight);
    });
    target.querySelectorAll('[data-current-rank-pref]').forEach(input => {
      input.checked = current.currentRank[input.dataset.currentRankPref];
    });
    target.querySelectorAll('[data-current-rank-scopes]').forEach(group => {
      group.disabled = !current.currentRank.enabled;
    });
  }

  function emitChanged(source) {
    try {
      window.dispatchEvent(new CustomEvent('go:prefs-changed', {detail: {prefs: Object.assign({}, current), source: source || 'local'}}));
    } catch (_) {}
  }

  function update(patch, options) {
    const opts = options || {};
    const prev = current;
    const next = sanitizePrefs({...prev, ...patch, currentRank: {...prev.currentRank, ...patch?.currentRank}});
    if (!opts.keepPreset) {
      const touchedPresetField = ['theme', 'style', 'density', 'fontScale', 'width', 'board', 'exportLight'].some(
        k => patch && Object.prototype.hasOwnProperty.call(patch, k) && next[k] !== prev[k]
      );
      if (touchedPresetField) next.preset = 'custom';
    }
    current = next;
    applyDom(current);
    if (opts.persist !== false) {
      saveStoredPrefs(browserStorage(), current);
    }
    syncControls(opts.controlsRoot);
    emitChanged(opts.source);
    return current;
  }

  function applyPreset(name, options) {
    const def = PRESETS[name];
    if (!def) return current;
    const opts = options || {};
    if (def.overlay) {
      const nextSpoiler = current.spoiler === 'hidden' && opts.toggle ? 'visible' : (def.spoiler || 'hidden');
      if (window.GoViewerSpoiler?.set) window.GoViewerSpoiler.set(nextSpoiler === 'hidden', opts.persist !== false);
      return update({spoiler: nextSpoiler}, {keepPreset: true, persist: opts.persist !== false, controlsRoot: opts.controlsRoot});
    }
    const patch = {
      preset: name,
      theme: def.theme,
      style: def.style,
      density: def.density,
      width: def.width !== undefined ? def.width : null,
      fontScale: def.fontScale !== undefined ? def.fontScale : 1,
      board: def.board || 'wood',
      exportLight: Boolean(def.exportLight),
    };
    const res = update(patch, {keepPreset: true, persist: opts.persist !== false, controlsRoot: opts.controlsRoot});
    // 同步既有子系统面板与按钮态
    if (window.GoViewerTheme?.apply) window.GoViewerTheme.apply(res.theme, {persist: false});
    if (window.GoViewerUiStyle?.apply) window.GoViewerUiStyle.apply(res.style, {persist: false});
    if (window.GoViewerUiWidth?.apply) window.GoViewerUiWidth.apply(res.width, {persist: false});
    if (def.bracketPresentation && document.body?.dataset.bootIndex === '1') {
      const modeAttr = toViewModeAttr(def.bracketPresentation);
      document.body.dataset.viewMode = modeAttr;
      const btnId = modeAttr === 'draw' ? 'btnViewDraw' : modeAttr === 'modern' ? 'btnViewModern' : 'btnViewWiki';
      const menu = document.getElementById('uiSettingsMenu');
      const wasOpen = Boolean(menu && menu.open);
      document.getElementById(btnId)?.click();
      if (wasOpen && menu) menu.open = true;
    }
    return res;
  }

  function bindPalettes(target) {
    const panel = target.querySelector('.ui-settings-panel');
    if (!panel || panel.querySelector('[data-palette-option]')) return;
    const anchor = panel.querySelector('[data-theme-option]')?.closest('.ui-settings-row');
    if (!anchor) return;
    const row = document.createElement('div');
    row.className = 'ui-settings-row ui-palette-row';
    row.innerHTML = '<span class="ui-settings-label">界面配色</span><div class="ui-palettes" role="group" aria-label="界面配色"></div>';
    for (const [id, {label, tone, accent, mast}] of Object.entries(PALETTES)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.paletteOption = id;
      button.textContent = label;
      button.onclick = () => update({tone, accent, mast}, {controlsRoot: target});
      row.lastElementChild.append(button);
    }
    anchor.after(row);
  }

  function bindControls(root) {
    const target = root || document;
    currentRoot = target;
    if (!target || !target.querySelectorAll) return;
    bindPalettes(target);
    const panel = target.querySelector('.ui-settings-panel');
    if (panel && !panel.querySelector('[data-player-record-mode]')) {
      panel.querySelector('.ui-settings-row')?.insertAdjacentHTML('afterend', `
        <div class="ui-settings-row">
          <span class="ui-settings-label">棋手战绩</span>
          <div class="view-toggle-group ui-settings-group" role="group" aria-label="棋手资料页战绩">
            <button class="view-toggle-btn" type="button" data-player-record-mode="compare">全部与正式</button>
            <button class="view-toggle-btn" type="button" data-player-record-mode="all">仅全部</button>
            <button class="view-toggle-btn" type="button" data-player-record-mode="formal">仅正式</button>
          </div>
        </div>
        <div class="ui-settings-row">
          <span class="ui-settings-label">中国等级分标签</span>
          <div class="view-toggle-group ui-settings-group" role="group" aria-label="中国等级分标签">
            <button class="view-toggle-btn" type="button" data-cwa-labels="off">隐藏</button>
            <button class="view-toggle-btn" type="button" data-cwa-labels="on">显示</button>
          </div>
        </div>`);
    }
    target.querySelectorAll('[data-cwa-labels]').forEach(btn => {
      btn.onclick = () => update({cwaRatingLabels: btn.dataset.cwaLabels === 'on'}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-player-record-mode]').forEach(btn => {
      btn.onclick = () => update({playerRecordMode: btn.dataset.playerRecordMode}, {controlsRoot: target});
    });

    target.querySelectorAll('[data-preset-option]').forEach(btn => {
      btn.onclick = () => applyPreset(btn.dataset.presetOption, {controlsRoot: target, toggle: true});
    });
    target.querySelectorAll('[data-density-range]').forEach(input => {
      const onVal = () => {
        const density = VALID_DENSITIES[input.valueAsNumber];
        if (density && density !== current.density) update({density}, {controlsRoot: target});
      };
      input.oninput = onVal;
      input.onchange = onVal;
    });
    target.querySelectorAll('[data-table-zebra-option]').forEach(btn => {
      btn.onclick = () => update({tableZebra: btn.dataset.tableZebraOption !== 'off'}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-ui-font-option]').forEach(btn => {
      btn.onclick = () => update({uiFont: btn.dataset.uiFontOption}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-title-font-option]').forEach(btn => {
      btn.onclick = () => update({titleFont: btn.dataset.titleFontOption}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-tone-option]').forEach(btn => {
      btn.onclick = () => update({tone: btn.dataset.toneOption}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-board-option]').forEach(btn => {
      btn.onclick = () => update({board: btn.dataset.boardOption}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-result-color-option]').forEach(btn => {
      btn.onclick = () => update({resultColor: btn.dataset.resultColorOption !== 'off'}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-font-scale-range]').forEach(input => {
      const onVal = () => update({fontScale: Number(input.value) / 100}, {controlsRoot: target});
      input.oninput = onVal;
      input.onchange = onVal;
    });
    target.querySelectorAll('[data-font-scale-reset]').forEach(btn => {
      btn.onclick = () => update({fontScale: 1}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-export-light-toggle]').forEach(cb => {
      cb.onchange = () => update({exportLight: Boolean(cb.checked)}, {controlsRoot: target});
    });
    target.querySelectorAll('[data-current-rank-pref]').forEach(input => {
      input.onchange = () => update({currentRank: {[input.dataset.currentRankPref]: input.checked}}, {controlsRoot: target});
    });
    syncControls(target);
  }

  function ensureListeners() {
    if (listenersBound) return;
    listenersBound = true;
    window.addEventListener('storage', event => {
      if (event.key !== PREFS_KEY || !event.newValue) return;
      try {
        current = sanitizePrefs(JSON.parse(event.newValue));
        applyDom(current);
        syncControls(currentRoot);
        emitChanged('storage');
      } catch (_) {}
    });
  }

  function init(options) {
    const opts = options || {};
    ensureListeners();
    applyDom(current);
    if (opts.controlsRoot) bindControls(opts.controlsRoot);
    return current;
  }

  rootScope.GoViewerPrefs = Object.assign({}, api, {
    get: () => Object.assign({}, current, {
      bracket: Object.assign({}, current.bracket),
      sidebar: Object.assign({}, current.sidebar),
      currentRank: {...current.currentRank},
    }),
    update,
    applyPreset,
    bindControls,
    syncControls,
    init,
  });
})(typeof window !== 'undefined' ? window : globalThis);

/* Shared header controls also run on the static homepage, before search is loaded. */
if (typeof document !== 'undefined') (() => {
  'use strict';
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

  function spoilerHref(href) {
    if (!spoilerMemoryHidden || canUseStorage()) return href;
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return href;
    url.searchParams.set('spoiler', '1');
    return url.href;
  }

  function syncSpoilerLinks(hidden) {
    if (canUseStorage()) return;
    document.querySelectorAll('.app-header a[href], .home-main a[href]').forEach(link => {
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
    const icon = btn.querySelector('.site-action-icon');
    if (icon) icon.outerHTML = window.GoViewerIcons.svg(hidden ? 'eye-off' : 'eye', {className: 'site-action-icon'});
    btn.title = hidden ? '防剧透已开启：点击关闭并显示全部赛果' : '隐藏胜负及可推知结果的内容，按区块揭示';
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
    // Apply runtime, unified preferences, and cross-tab state together.
    const pref = next ? 'hidden' : 'visible';
    if (persist || window.GoViewerPrefs?.get?.()?.spoiler !== pref) {
      window.GoViewerPrefs?.update?.({spoiler: pref}, {keepPreset: true, persist, source: 'spoiler'});
    }
    if (persist) {
      try { localStorage.setItem(SPOILER_KEY, next ? 'hidden' : 'visible'); } catch (_) {}
      const url = new URL(location.href);
      if (url.searchParams.has('spoiler') || url.searchParams.get('preset') === 'spoiler' || !canUseStorage()) {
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
    href: spoilerHref,
    set: setSpoilerHidden,
    setHidden: setSpoilerHidden,
    toggle: () => setSpoilerHidden(!spoilerMemoryHidden, true),
  };

  function initBackToTop(header) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'back-to-top';
    button.title = '回到顶部';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = window.GoViewerIcons.svg('arrow-right');
    button.hidden = true;
    document.body.append(button);

    const workspace = document.querySelector('.app-container');
    const table = document.querySelector('#tableView .table-scroll');
    const viewport = document.getElementById('viewport');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const lists = '.player-games-scroll, .career-scroll, .ratings-table-container, .players-table-wrap, .annual-table-scroll, .h2h-table-wrap';
    let nested = null;
    let frame = 0;

    // Only follow reading surfaces. Panning a bracket or scrolling a drawer is unrelated.
    function surfaces() {
      const page = document.scrollingElement;
      if (workspace) {
        const list = document.body.dataset.contentView === 'table';
        if (!list && !viewport.querySelector('#canvas > .team-results[data-team-view="round"]')) return [];
        return [workspace, document.getElementById('mainView'), list ? table : viewport];
      }
      if (nested?.isConnected && nested.scrollTop) {
        const bounds = nested.getBoundingClientRect();
        if (bounds.bottom > 0 && bounds.top < window.innerHeight) return [page, nested];
      }
      return [page];
    }

    // Inspect only the rows near the resting position, once scrolling settles.
    let settle;
    function avoidActions() {
      const box = button.getBoundingClientRect();
      if (!box.width) return;
      const style = getComputedStyle(button);
      const right = document.documentElement.clientWidth - parseFloat(style.right);
      const bottom = window.innerHeight - parseFloat(style.bottom);
      const rows = new Set();
      for (const y of [bottom - 1, bottom - box.height / 2, bottom - box.height + 1]) {
        for (const el of document.elementsFromPoint(right - box.width / 2, y)) {
          const row = el.closest('tr, .team-tie, .table-pager');
          if (row) rows.add(row);
        }
      }
      let dx = 0, dy = 0;
      for (const row of rows) {
        const controls = row.querySelectorAll('.table-actions .btn, .player-games-sgf-btn, .h2h-actions .btn, .series-toggle, .table-pager button');
        const rects = Array.from(controls, control => control.getBoundingClientRect())
          .filter(r => r.width && r.top < bottom && r.bottom > bottom - box.height);
        if (!rects.some(r => r.right > right - box.width && r.left < right)) continue;
        const left = Math.min(...rects.map(r => r.left));
        if (left > box.width + 14) {
          dx = Math.min(dx, left - 6 - right);
          dy = Math.min(dy, Math.max(...rects.map(r => r.bottom)) - bottom);
        } else dy = Math.min(dy, Math.min(...rects.map(r => r.top)) - 6 - bottom);
      }
      button.style.transform = `translate(${dx}px, ${dy}px)`;
    }
    function refresh() {
      frame = 0;
      const hidden = !surfaces().some(el => el.clientHeight && el.scrollTop >= el.clientHeight);
      if (button.hidden !== hidden) button.hidden = hidden;
      clearTimeout(settle);
      if (!hidden) settle = setTimeout(avoidActions, 120);
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(refresh);
    }
    document.addEventListener('scroll', event => {
      if (event.target instanceof Element && event.target.matches(lists)) nested = event.target;
      schedule();
    }, {capture: true, passive: true});
    window.addEventListener('resize', schedule);
    window.addEventListener('pageshow', schedule);
    if (workspace) {
      const observer = new MutationObserver(schedule);
      observer.observe(document.body, {attributes: true, attributeFilter: ['data-content-view', 'data-edition-state']});
      observer.observe(document.getElementById('canvas'), {childList: true});
    }
    button.addEventListener('click', () => {
      const targets = surfaces();
      const behavior = reducedMotion.matches ? 'instant' : 'smooth';
      header.querySelector('a[href]')?.focus({preventScroll: true});
      for (const el of targets) {
        if (el.scrollTop) el.scrollTo({top: 0, behavior});
      }
    });
    refresh();
  }

  function initHeader() {
    const header = document.querySelector('.app-header--global');
    const button = header?.querySelector('.header-menu-trigger');
    if (!button || header.hasAttribute('data-header-ready')) return;
    header.setAttribute('data-header-ready', '');
    initBackToTop(header);
    const settings = header.querySelector('.ui-settings-menu');
    const nav = header.querySelector('.global-nav');
    const actions = header.querySelector('.header-actions');
    const search = header.querySelector('.global-search-trigger');
    const section = nav.querySelector('[aria-current="page"]')?.textContent || '菜单';
    button.textContent = section;
    button.setAttribute('aria-label', section + ' · 菜单');
    const settingsButton = settings?.querySelector('summary');
    if (settingsButton) settingsButton.title = '界面设置';
    // 保留原有按钮文字，供辅助技术和展开的手机菜单使用。
    const addIcon = (control, name) => {
      if (!control) return;
      control.insertAdjacentHTML('afterbegin', window.GoViewerIcons.svg(name, {className: 'site-action-icon'}));
    };
    addIcon(button, 'menu');
    addIcon(settingsButton, 'sliders-horizontal');
    addIcon(header.querySelector('#btnSpoilerToggle'), document.body.dataset.spoiler === 'hidden' ? 'eye-off' : 'eye');
    if (search) search.title = '全站搜索（' + (/Mac|iPhone|iPad|iPod/.test(navigator.platform || '') ? '⌘K' : 'Ctrl K') + '）';
    const narrow = matchMedia('(max-width: 900px)');
    const mobile = matchMedia('(max-width: 760px)');
    const layout = () => {
      const focus = nav.contains(document.activeElement) ? document.activeElement : null;
      if (mobile.matches) actions.before(nav);
      else if (narrow.matches) actions.after(nav);
      else search.before(nav);
      focus?.focus();
    };
    narrow.addEventListener('change', layout);
    mobile.addEventListener('change', layout);
    layout();
    const closed = () => button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
    });
    document.addEventListener('click', event => {
      if (!settings?.contains(event.target) && settings?.open) settings.open = false;
      if (!header.contains(event.target) && !document.querySelector('dialog[open]')) closed();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (settings?.open) {
        event.preventDefault();
        settings.open = false;
        settings.querySelector('summary').focus();
      } else if (button.getAttribute('aria-expanded') === 'true') {
        closed();
        if (button.getClientRects().length) button.focus();
      }
    }, true);
    let initial = spoilerMemoryHidden;
    try {
      const q = new URLSearchParams(location.search).get('spoiler');
      if (q === '1' || q === 'hidden') initial = true;
      else if (q === '0' || q === 'visible') initial = false;
      else if (localStorage.getItem(SPOILER_KEY) === 'hidden') initial = true;
    } catch (_) {}
    const optedIn = ['1', 'hidden'].includes(new URLSearchParams(location.search).get('spoiler'));
    setSpoilerHidden(initial, optedIn);
    const carrySpoiler = event => {
      if (!(event.target instanceof Element) || !spoilerMemoryHidden || canUseStorage()) return;
      const link = event.target.closest('a[href]');
      const href = link?.getAttribute('href');
      if (href && !href.startsWith('#') && !link.hasAttribute('download')) link.href = spoilerHref(href);
    };
    document.addEventListener('click', carrySpoiler, true);
    document.addEventListener('auxclick', carrySpoiler, true);
    const btn = document.getElementById('btnSpoilerToggle');
    if (btn) btn.addEventListener('click', () => window.GoViewerSpoiler.toggle());

    window.addEventListener('storage', event => {
      if (event.key === SPOILER_KEY) {
        setSpoilerHidden(event.newValue === 'hidden', false);
      }
    });
  }

  window.GoViewerHeader = {init: initHeader};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initHeader);
  else initHeader();
})();
