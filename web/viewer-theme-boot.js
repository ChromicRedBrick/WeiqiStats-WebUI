/* 首屏防闪屏引导：统一解析 go_viewer_prefs_v2 与旧键及 URL 偏好；首页额外恢复视图呈现、排布方向与侧栏宽度。 */
(function () {
  var pref = 'light';
  var uiStyle = 'archive';
  var density = 'compact';
  var tableZebra = true;
  var fontScale = 1;
  var uiFont = 'sans';
  var titleFont = 'serif';
  var uiTone = 'paper';
  var uiWidth = '';
  var uiAccent = 'blue';
  var mast = 'paper';
  var uiBoard = 'wood';
  var uiPreset = 'archive';
  var resultColor = false;
  var currentRank = {enabled: true, profiles: true, events: true, games: false};
  var spoiler = 'visible';
  var VALID_ACCENTS = ['seal', 'indigo', 'blue', 'sky', 'teal', 'violet', 'plum', 'amber', 'ink'];
  var VALID_TONES = ['paper', 'snow', 'neutral', 'celadon', 'parchment'];
  var VALID_UI_FONTS = ['sans', 'serif', 'kai'];
  var VALID_TITLE_FONTS = ['inherit', 'serif', 'kai', 'sans'];
  var isIndex = Boolean(document.body && document.body.dataset && document.body.dataset.bootIndex === '1');
  var presentation = 'wiki';
  var orientation = 'horizontal';
  var storedSidebarCollapsed = false;
  var params = new URLSearchParams(location.search);

  function mapPresToAttr(v) {
    if (v === 'cards' || v === 'modern') return 'modern';
    if (v === 'board' || v === 'draw') return 'draw';
    return 'wiki';
  }

  try {
    var rawV2 = localStorage.getItem('go_viewer_prefs_v2');
    var v2 = rawV2 ? JSON.parse(rawV2) : null;
    if (v2 && typeof v2 === 'object') {
      if (v2.preset) uiPreset = v2.preset;
      if (v2.theme === 'light' || v2.theme === 'dark' || v2.theme === 'auto') pref = v2.theme;
      if (v2.density === 'compact' || v2.density === 'standard' || v2.density === 'comfortable') {
        density = v2.density;
      } else if (v2.style === 'modern' || v2.style === 'traditional') {
        density = v2.style === 'modern' ? 'standard' : 'compact';
      }
      if (typeof v2.tableZebra === 'boolean') tableZebra = v2.tableZebra;
      var fs = parseFloat(v2.fontScale);
      if (isFinite(fs) && fs >= 0.9 && fs <= 1.25) fontScale = Math.round(fs * 100) / 100;
      if (VALID_UI_FONTS.indexOf(v2.uiFont) >= 0) uiFont = v2.uiFont;
      if (VALID_TITLE_FONTS.indexOf(v2.titleFont) >= 0) titleFont = v2.titleFont;
      if (VALID_TONES.indexOf(v2.tone) >= 0) uiTone = v2.tone;
      if (v2.width !== null && v2.width !== undefined) {
        var pw = parseInt(v2.width, 10);
        if (isFinite(pw) && pw >= 40 && pw <= 100) uiWidth = String(pw);
      }
      if (VALID_ACCENTS.indexOf(v2.accent) >= 0) uiAccent = v2.accent;
      if (v2.mast === 'indigo' || v2.mast === 'obsidian') mast = v2.mast;
      if (v2.mast === undefined && v2.tone === 'paper' && v2.accent === 'indigo') uiAccent = 'blue';
      if (v2.board === 'wood' || v2.board === 'plain' || v2.board === 'contrast') uiBoard = v2.board;
      if (typeof v2.resultColor === 'boolean') resultColor = v2.resultColor;
      if (v2.currentRank && typeof v2.currentRank === 'object') {
        ['enabled', 'profiles', 'events', 'games'].forEach(function (k) {
          if (typeof v2.currentRank[k] === 'boolean') currentRank[k] = v2.currentRank[k];
        });
      }
      if (v2.spoiler === 'hidden' || v2.spoiler === 'visible') spoiler = v2.spoiler;
      if (isIndex && v2.bracket) {
        if (v2.bracket.presentation) presentation = mapPresToAttr(v2.bracket.presentation);
        if (v2.bracket.orientation === 'horizontal' || v2.bracket.orientation === 'vertical') {
          orientation = v2.bracket.orientation;
        }
      }
      if (isIndex && v2.sidebar) {
        var sw2 = parseFloat(v2.sidebar.width);
        if (isFinite(sw2) && sw2 >= 13 && sw2 <= 26) {
          document.documentElement.style.setProperty('--sidebar-width', sw2 + 'rem');
        }
        storedSidebarCollapsed = Boolean(v2.sidebar.collapsed);
      }
    } else {
      var legacy = isIndex ? localStorage.getItem('go_bracket_view_mode_v2') : null;
      var storedTheme = localStorage.getItem('go_viewer_theme_v1');
      if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'auto') pref = storedTheme;
      else if (isIndex && legacy === 'modern') pref = 'dark';

      var storedStyle = localStorage.getItem('go_viewer_ui_style_v1');
      if (storedStyle === 'modern' || storedStyle === 'traditional') {
        density = storedStyle === 'modern' ? 'standard' : 'compact';
      }

      var storedWidth = parseInt(localStorage.getItem('go_viewer_ui_width_v1'), 10);
      if (isFinite(storedWidth) && storedWidth >= 40 && storedWidth <= 100) uiWidth = String(storedWidth);

      if (localStorage.getItem('go_viewer_spoiler_v1') === 'hidden') spoiler = 'hidden';

      if (isIndex) {
        var storedPres = localStorage.getItem('go_bracket_presentation_v1');
        var storedOrient = localStorage.getItem('go_bracket_orientation_v1');
        presentation = storedPres ? mapPresToAttr(storedPres) : (legacy === 'modern' ? 'modern' : 'wiki');
        if (storedOrient === 'horizontal' || storedOrient === 'vertical') orientation = storedOrient;
        var storedSidebar = parseFloat(localStorage.getItem('go_sidebar_width_v1'));
        if (isFinite(storedSidebar) && storedSidebar >= 13 && storedSidebar <= 26) {
          document.documentElement.style.setProperty('--sidebar-width', storedSidebar + 'rem');
        }
        storedSidebarCollapsed = localStorage.getItem('go_sidebar_collapsed_v1') === '1';
      }
    }
  } catch (_) {}

  var PRESET_DEFAULTS = {
    archive: {theme: 'light', density: 'compact', width: '', fontScale: 1, board: 'wood'},
    reading: {theme: 'auto', density: 'standard', width: '', fontScale: 1, board: 'wood'},
    present: {theme: 'dark', density: 'comfortable', width: '100', fontScale: 1.15, board: 'contrast', mode: 'draw'},
    spoiler: {spoiler: 'hidden'},
    print: {theme: 'light', density: 'compact', width: '100', fontScale: 1, board: 'plain'}
  };
  var qPreset = params.get('preset');
  if (qPreset && PRESET_DEFAULTS[qPreset]) {
    var pdef = PRESET_DEFAULTS[qPreset];
    if (qPreset === 'spoiler') {
      spoiler = 'hidden';
    } else {
      uiPreset = qPreset;
      pref = pdef.theme;
      density = pdef.density;
      uiWidth = pdef.width;
      fontScale = pdef.fontScale;
      uiBoard = pdef.board;
      if (isIndex && pdef.mode) presentation = pdef.mode;
    }
  }

  var qTheme = params.get('theme');
  if (qTheme === 'light' || qTheme === 'dark' || qTheme === 'auto') pref = qTheme;

  var qStyle = params.get('style');
  if ((qStyle === 'modern' || qStyle === 'traditional') && !params.has('density') && !qPreset) {
    density = qStyle === 'modern' ? 'standard' : 'compact';
  }
  var qDensity = params.get('density');
  if (qDensity === 'compact' || qDensity === 'standard' || qDensity === 'comfortable') density = qDensity;

  var qZebra = params.get('zebra');
  if (qZebra === '0' || qZebra === 'off' || qZebra === 'false') tableZebra = false;
  else if (qZebra === '1' || qZebra === 'on' || qZebra === 'true') tableZebra = true;

  var qScale = parseFloat(params.get('fontScale'));
  if (isFinite(qScale) && qScale >= 0.9 && qScale <= 1.25) fontScale = Math.round(qScale * 100) / 100;

  var qUiFont = params.get('uiFont');
  if (qUiFont && VALID_UI_FONTS.indexOf(qUiFont) >= 0) uiFont = qUiFont;

  var qTitleFont = params.get('titleFont');
  if (qTitleFont && VALID_TITLE_FONTS.indexOf(qTitleFont) >= 0) titleFont = qTitleFont;

  var qTone = params.get('tone');
  if (qTone && VALID_TONES.indexOf(qTone) >= 0) uiTone = qTone;

  var qAccent = params.get('accent');
  if (qAccent && VALID_ACCENTS.indexOf(qAccent) >= 0) uiAccent = qAccent;

  var qBoard = params.get('board');
  if (qBoard === 'wood' || qBoard === 'plain' || qBoard === 'contrast') uiBoard = qBoard;

  var qResultColor = params.get('resultColor');
  if (qResultColor === '0' || qResultColor === 'off' || qResultColor === 'false') resultColor = false;
  else if (qResultColor === '1' || qResultColor === 'on' || qResultColor === 'true') resultColor = true;

  var qWidth = params.get('width');
  if (qWidth === 'auto' || qWidth === 'default') {
    uiWidth = '';
  } else if (qWidth !== null) {
    var parsedWidth = parseInt(qWidth, 10);
    if (isFinite(parsedWidth) && parsedWidth >= 40 && parsedWidth <= 100) uiWidth = String(parsedWidth);
  }

  var qSpoiler = params.get('spoiler');
  if (qSpoiler === '1' || qSpoiler === 'hidden') spoiler = 'hidden';
  else if (qSpoiler === '0' || qSpoiler === 'visible') spoiler = 'visible';

  if (isIndex) {
    var qMode = params.get('mode');
    var qOrient = params.get('orient');
    if (qMode) presentation = mapPresToAttr(qMode);
    if (qOrient === 'horizontal' || qOrient === 'vertical') orientation = qOrient;
  }

  var resolved = pref === 'dark' || (pref === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
    ? 'dark' : 'light';
  document.documentElement.dataset.themePref = pref;
  document.documentElement.dataset.uiStyle = uiStyle;
  document.documentElement.dataset.density = density;
  document.documentElement.dataset.tableZebra = tableZebra ? 'on' : 'off';
  document.documentElement.dataset.uiFont = uiFont;
  document.documentElement.dataset.titleFont = titleFont;
  document.documentElement.dataset.tone = uiTone;
  document.documentElement.dataset.accent = uiAccent;
  document.documentElement.dataset.mast = mast;
  document.documentElement.dataset.board = uiBoard;
  document.documentElement.dataset.resultColor = resultColor ? 'on' : 'off';
  ['profiles', 'events', 'games'].forEach(function (scope) {
    document.documentElement.toggleAttribute('data-rank-' + scope, Boolean(currentRank.enabled && currentRank[scope]));
  });
  document.documentElement.dataset.preset = uiPreset;
  document.documentElement.style.setProperty('--ui-font-scale', String(fontScale));
  if (uiWidth) {
    document.documentElement.dataset.uiWidth = uiWidth;
    document.documentElement.style.setProperty('--ui-content-width', uiWidth + '%');
    document.documentElement.style.setProperty('--ui-content-vw', uiWidth + 'vw');
    document.documentElement.style.setProperty('--ui-width-scale', String(Number(uiWidth) / 100));
  }

  if (document.body) {
    document.body.dataset.themePref = pref;
    document.body.dataset.theme = resolved;
    document.body.dataset.uiStyle = uiStyle;
    document.body.dataset.density = density;
    document.body.dataset.tableZebra = tableZebra ? 'on' : 'off';
    document.body.dataset.uiFont = uiFont;
    document.body.dataset.titleFont = titleFont;
    document.body.dataset.tone = uiTone;
    document.body.dataset.accent = uiAccent;
    document.body.dataset.mast = mast;
    document.body.dataset.board = uiBoard;
    document.body.dataset.resultColor = resultColor ? 'on' : 'off';
    document.body.dataset.preset = uiPreset;
    document.body.style.colorScheme = resolved;
    document.body.dataset.spoiler = spoiler;
    if (isIndex) {
      document.body.dataset.viewMode = presentation;
      document.body.dataset.bracketOrientation = orientation;
      if (storedSidebarCollapsed) document.body.classList.add('sidebar-collapsed');
    }
  }
})();
