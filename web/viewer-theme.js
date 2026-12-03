/* 外观主题状态模块：统一管理 light / dark / auto 偏好、系统跟随与跨页同步。 */
(function () {
  'use strict';

  const THEME_KEY = 'go_viewer_theme_v1';
  const VALID = ['light', 'dark', 'auto'];
  let currentPreference = 'light';
  let currentRoot = null;
  let toggleButton = null;
  let listenersBound = false;

  function normalize(value, fallback) {
    if (VALID.includes(value)) return value;
    return VALID.includes(fallback) ? fallback : 'light';
  }

  function resolve(preference) {
    if (preference === 'dark') return 'dark';
    if (preference === 'light') return 'light';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function getStoredPreference() {
    try {
      const stored = localStorage.getItem(THEME_KEY) || '';
      return VALID.includes(stored) ? stored : '';
    } catch (_) {
      return '';
    }
  }

  function getUrlPreference() {
    try {
      const value = new URLSearchParams(window.location.search).get('theme') || '';
      return VALID.includes(value) ? value : '';
    } catch (_) {
      return '';
    }
  }

  function getPreference(options) {
    const opts = options || {};
    if (!opts.ignoreUrl) {
      const fromUrl = getUrlPreference();
      if (fromUrl) return fromUrl;
    }
    const stored = getStoredPreference();
    if (stored) return stored;
    return normalize(opts.fallback, 'light');
  }

  function getEffective() {
    const attr = document.body && document.body.dataset ? document.body.dataset.theme : '';
    if (attr === 'light' || attr === 'dark') return attr;
    return resolve(currentPreference);
  }

  function syncButtons(root) {
    const target = root || currentRoot || document;
    if (!target || !target.querySelectorAll) return;
    target.querySelectorAll('[data-theme-option]').forEach(button => {
      const active = button.dataset.themeOption === currentPreference;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function syncToggle(effective) {
    if (!toggleButton) return;
    const isDark = effective === 'dark';
    toggleButton.setAttribute('aria-pressed', String(isDark));
    toggleButton.setAttribute('title', isDark ? '切换到浅色外观' : '切换到深色外观');
  }

  function apply(preference, options) {
    const opts = options || {};
    const pref = normalize(preference, opts.fallback);
    const effective = resolve(pref);
    currentPreference = pref;
    if (document.documentElement) {
      document.documentElement.dataset.themePref = pref;
    }
    if (document.body) {
      document.body.dataset.theme = effective;
      document.body.dataset.themePref = pref;
      document.body.style.colorScheme = effective;
    }
    if (opts.persist) {
      try {
        localStorage.setItem(THEME_KEY, pref);
      } catch (_) {}
      window.GoViewerPrefs?.update?.({theme: pref});
    }
    syncButtons(opts.buttonsRoot);
    syncToggle(effective);
    try {
      window.dispatchEvent(new CustomEvent('go:theme-changed', {detail: {preference: pref, effective}}));
    } catch (_) {}
    return {preference: pref, effective};
  }

  function setPreference(preference, options) {
    return apply(preference, Object.assign({}, options || {}, {persist: true}));
  }

  function toggle(options) {
    const next = getEffective() === 'dark' ? 'light' : 'dark';
    return setPreference(next, options);
  }

  function bindButtons(root) {
    const target = root || document;
    currentRoot = target;
    if (!target || !target.querySelectorAll) return;
    target.querySelectorAll('[data-theme-option]').forEach(button => {
      button.onclick = () => setPreference(button.dataset.themeOption, {buttonsRoot: target});
    });
    syncButtons(target);
  }

  function bindToggle(target) {
    const button = typeof target === 'string' ? document.querySelector(target) : target;
    toggleButton = button || null;
    if (!toggleButton) return null;
    toggleButton.onclick = () => toggle();
    syncToggle(getEffective());
    return toggleButton;
  }

  function ensureListeners() {
    if (listenersBound) return;
    listenersBound = true;
    if (window.matchMedia) {
      const scheme = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        if (currentPreference === 'auto') apply('auto', {persist: false});
      };
      if (scheme.addEventListener) scheme.addEventListener('change', onChange);
      else if (scheme.addListener) scheme.addListener(onChange);
    }
    window.addEventListener('storage', event => {
      if (event.key !== THEME_KEY || !VALID.includes(event.newValue)) return;
      apply(event.newValue, {persist: false});
    });
  }

  function init(options) {
    const opts = options || {};
    ensureListeners();
    const hadStored = Boolean(getStoredPreference());
    const pref = getPreference(opts);
    const shouldPersist = Boolean(opts.persistIfMissing && !hadStored);
    if (opts.buttonsRoot !== false) {
      currentRoot = opts.buttonsRoot || document;
    }
    if (opts.toggleSelector) {
      const el = typeof opts.toggleSelector === 'string'
        ? document.querySelector(opts.toggleSelector) : opts.toggleSelector;
      toggleButton = el || null;
    }
    const result = apply(pref, {persist: shouldPersist, buttonsRoot: currentRoot, fallback: opts.fallback});
    if (opts.buttonsRoot !== false) bindButtons(currentRoot);
    if (toggleButton) bindToggle(toggleButton);
    return result;
  }

  window.GoViewerTheme = {
    THEME_KEY,
    resolve,
    getStoredPreference,
    getPreference,
    getEffective,
    apply,
    setPreference,
    toggle,
    bindButtons,
    bindToggle,
    init,
  };
})();

/* 界面样式状态模块：统一管理 modern（现代）/ traditional（传统）偏好与跨页同步。 */
(function () {
  'use strict';

  const STYLE_KEY = 'go_viewer_ui_style_v1';
  const VALID = ['modern', 'traditional'];
  let currentStyle = 'traditional';
  let currentRoot = null;
  let listenersBound = false;

  function normalize(value, fallback) {
    if (VALID.includes(value)) return value;
    return VALID.includes(fallback) ? fallback : 'traditional';
  }

  function getStoredStyle() {
    try {
      const stored = localStorage.getItem(STYLE_KEY) || '';
      return VALID.includes(stored) ? stored : '';
    } catch (_) {
      return '';
    }
  }

  function getUrlStyle() {
    try {
      const value = new URLSearchParams(window.location.search).get('style') || '';
      return VALID.includes(value) ? value : '';
    } catch (_) {
      return '';
    }
  }

  function get(options) {
    const opts = options || {};
    if (!opts.ignoreUrl) {
      const fromUrl = getUrlStyle();
      if (fromUrl) return fromUrl;
    }
    const stored = getStoredStyle();
    if (stored) return stored;
    return normalize(opts.fallback, 'traditional');
  }

  function syncButtons(root) {
    const target = root || currentRoot || document;
    if (!target || !target.querySelectorAll) return;
    target.querySelectorAll('[data-ui-style-option]').forEach(button => {
      const active = button.dataset.uiStyleOption === currentStyle;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function syncUrlParam(style) {
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('style')) return;
      url.searchParams.set('style', style);
      if (url.search !== window.location.search) {
        window.history.replaceState(window.history.state, '', url);
      }
    } catch (_) {}
  }

  function apply(style, options) {
    const opts = options || {};
    const next = normalize(style, opts.fallback);
    currentStyle = next;
    if (document.documentElement) {
      document.documentElement.dataset.uiStyle = next;
    }
    if (document.body) {
      document.body.dataset.uiStyle = next;
    }
    if (opts.persist) {
      try {
        localStorage.setItem(STYLE_KEY, next);
      } catch (_) {}
      if (window.GoViewerPrefs?.update) {
        const cur = window.GoViewerPrefs.get();
        const prevDefault = cur.style === 'modern' ? 'standard' : 'compact';
        const nextPatch = {style: next};
        if (cur.density === prevDefault) {
          nextPatch.density = next === 'modern' ? 'standard' : 'compact';
        }
        window.GoViewerPrefs.update(nextPatch);
      }
    }
    if (opts.syncUrl) {
      syncUrlParam(next);
    }
    syncButtons(opts.buttonsRoot);
    try {
      window.dispatchEvent(new CustomEvent('go:ui-style-changed', {detail: {style: next}}));
    } catch (_) {}
    return next;
  }

  function set(style, options) {
    return apply(style, Object.assign({}, options || {}, {persist: true, syncUrl: true}));
  }

  function bindButtons(root) {
    const target = root || document;
    currentRoot = target;
    if (!target || !target.querySelectorAll) return;
    target.querySelectorAll('[data-ui-style-option]').forEach(button => {
      button.onclick = () => set(button.dataset.uiStyleOption, {buttonsRoot: target});
    });
    syncButtons(target);
  }

  function ensureListeners() {
    if (listenersBound) return;
    listenersBound = true;
    window.addEventListener('storage', event => {
      if (event.key !== STYLE_KEY || !VALID.includes(event.newValue)) return;
      apply(event.newValue, {persist: false});
    });
  }

  function init(options) {
    const opts = options || {};
    ensureListeners();
    const style = get(opts);
    if (opts.buttonsRoot !== false) {
      currentRoot = opts.buttonsRoot || document;
    }
    const result = apply(style, {persist: false, buttonsRoot: currentRoot, fallback: opts.fallback});
    if (opts.buttonsRoot !== false) bindButtons(currentRoot);
    return result;
  }

  window.GoViewerUiStyle = {
    STYLE_KEY,
    getStoredStyle,
    getUrlStyle,
    get,
    apply,
    set,
    bindButtons,
    init,
  };
})();

/* 横向宽度状态模块：通过滑块调节内容区最大宽度（60%~100%），空值随当前界面样式默认。 */
(function () {
  'use strict';

  const WIDTH_KEY = 'go_viewer_ui_width_v1';
  const MIN_WIDTH = 60;
  const MAX_WIDTH = 100;
  let currentWidth = null;
  let currentRoot = null;
  let listenersBound = false;

  function normalize(value) {
    if (value === null || value === undefined || value === '' || value === 'auto' || value === 'default') {
      return null;
    }
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return null;
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n));
  }

  function defaultKnobValue() {
    const style = document.documentElement?.dataset?.uiStyle || document.body?.dataset?.uiStyle || 'traditional';
    return style === 'traditional' ? 100 : 75;
  }

  function getStoredWidth() {
    try {
      return normalize(localStorage.getItem(WIDTH_KEY));
    } catch (_) {
      return null;
    }
  }

  function getUrlWidth() {
    try {
      const raw = new URLSearchParams(window.location.search).get('width');
      if (raw === null) return undefined;
      if (raw === 'auto' || raw === 'default') return null;
      const n = normalize(raw);
      return n === null ? undefined : n;
    } catch (_) {
      return undefined;
    }
  }

  function get(options) {
    const opts = options || {};
    if (!opts.ignoreUrl) {
      const fromUrl = getUrlWidth();
      if (fromUrl !== undefined) return fromUrl;
    }
    return getStoredWidth();
  }

  function syncControls(root) {
    const target = root || currentRoot || document;
    if (!target || !target.querySelectorAll) return;
    const isCustom = currentWidth !== null;
    const knobVal = isCustom ? currentWidth : defaultKnobValue();
    target.querySelectorAll('[data-ui-width-range]').forEach(input => {
      input.value = String(knobVal);
      input.setAttribute('aria-valuetext', isCustom ? `${currentWidth}%` : '默认');
    });
    target.querySelectorAll('[data-ui-width-value]').forEach(el => {
      el.textContent = isCustom ? `${currentWidth}%` : '默认';
    });
    target.querySelectorAll('[data-ui-width-reset]').forEach(button => {
      button.disabled = !isCustom;
    });
  }

  function syncUrlParam(width) {
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('width')) return;
      url.searchParams.set('width', width === null ? 'auto' : String(width));
      if (url.search !== window.location.search) {
        window.history.replaceState(window.history.state, '', url);
      }
    } catch (_) {}
  }

  function apply(width, options) {
    const opts = options || {};
    const next = normalize(width);
    currentWidth = next;
    const root = document.documentElement;
    if (root) {
      if (next !== null) {
        root.dataset.uiWidth = String(next);
        root.style.setProperty('--ui-content-width', `${next}%`);
        root.style.setProperty('--ui-content-vw', `${next}vw`);
      } else {
        delete root.dataset.uiWidth;
        root.style.removeProperty('--ui-content-width');
        root.style.removeProperty('--ui-content-vw');
      }
    }
    if (opts.persist) {
      try {
        if (next !== null) localStorage.setItem(WIDTH_KEY, String(next));
        else localStorage.removeItem(WIDTH_KEY);
      } catch (_) {}
      window.GoViewerPrefs?.update?.({width: next});
    }
    if (opts.syncUrl) {
      syncUrlParam(next);
    }
    syncControls(opts.controlsRoot);
    try {
      window.dispatchEvent(new CustomEvent('go:ui-width-changed', {detail: {width: next}}));
    } catch (_) {}
    return next;
  }

  function set(width, options) {
    return apply(width, Object.assign({}, options || {}, {persist: true, syncUrl: true}));
  }

  function reset(options) {
    return apply(null, Object.assign({}, options || {}, {persist: true, syncUrl: true}));
  }

  function bindControls(root) {
    const target = root || document;
    currentRoot = target;
    if (!target || !target.querySelectorAll) return;
    target.querySelectorAll('[data-ui-width-range]').forEach(input => {
      const handle = () => set(input.value, {controlsRoot: target});
      input.oninput = handle;
      input.onchange = handle;
    });
    target.querySelectorAll('[data-ui-width-reset]').forEach(button => {
      button.onclick = () => reset({controlsRoot: target});
    });
    syncControls(target);
  }

  function ensureListeners() {
    if (listenersBound) return;
    listenersBound = true;
    window.addEventListener('storage', event => {
      if (event.key !== WIDTH_KEY) return;
      apply(event.newValue, {persist: false});
    });
    window.addEventListener('go:ui-style-changed', () => {
      if (currentWidth === null) syncControls();
    });
  }

  function init(options) {
    const opts = options || {};
    ensureListeners();
    const width = get(opts);
    if (opts.controlsRoot !== false) {
      currentRoot = opts.controlsRoot || document;
    }
    const result = apply(width, {persist: false, controlsRoot: currentRoot});
    if (opts.controlsRoot !== false) bindControls(currentRoot);
    return result;
  }

  window.GoViewerUiWidth = {
    WIDTH_KEY,
    MIN_WIDTH,
    MAX_WIDTH,
    getStoredWidth,
    getUrlWidth,
    get,
    apply,
    set,
    reset,
    bindControls,
    init,
  };
})();
