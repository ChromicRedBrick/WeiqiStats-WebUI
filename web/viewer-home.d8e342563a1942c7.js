/* Appearance and the lightweight launcher. Search code is loaded on demand. */
(function () {
  'use strict';
  const trigger = document.getElementById('btnCommand');
  const heroTrigger = document.getElementById('homeSearchTrigger');
  const settings = document.getElementById('uiSettingsMenu');
  window.GoViewerTheme?.init({buttonsRoot: settings});
  window.GoViewerUiStyle?.init();
  window.GoViewerUiWidth?.init({controlsRoot: settings});
  window.GoViewerPrefs?.init({controlsRoot: settings});
  if (!trigger) return;
  const source = new URL(document.currentScript.src);
  const osKey = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '') ? '⌘K' : 'Ctrl K';
  trigger.querySelector('kbd').textContent = osKey;
  trigger.title = '全站搜索（' + osKey + '）';
  trigger.setAttribute('aria-keyshortcuts', (osKey === '⌘K' ? 'Meta+K' : 'Control+K') + ' /');
  trigger.hidden = false;
  if (heroTrigger) {
    const kbd = heroTrigger.querySelector('kbd');
    if (kbd) kbd.textContent = osKey;
    heroTrigger.title = '全站搜索（' + osKey + '）';
  }
  const asset = name => {
    const url = new URL(name, source);
    url.search = source.search;
    return url.href;
  };
  const loaded = new Set();
  const dependencies = [
    'viewer-dialogs.2c0b144186451782.css', 'viewer-model-core.d63696d564d0a4ed.js', 'viewer-flags.c3fa108cca29db6e.js',
    'viewer-data-client.0bdac502cfef18d1.js', 'viewer-ui.a0d41d570265f5d4.js', 'viewer-shell.df03207bb8822010.js'
  ];
  function load(name) {
    if (loaded.has(name)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const css = name.endsWith('.css');
      const node = document.createElement(css ? 'link' : 'script');
      node.onload = () => { loaded.add(name); resolve(); };
      node.onerror = () => { node.remove(); reject(new Error(name)); };
      if (css) {
        node.rel = 'stylesheet';
        node.href = asset(name);
      } else node.src = asset(name);
      document.head.append(node);
    });
  }
  let opening = null;
  const status = document.createElement('span');
  status.className = 'home-search-status';
  status.setAttribute('role', 'status');
  status.hidden = true;
  trigger.after(status);
  function openSearch() {
    if (window.GoViewerCommand) {
      window.GoViewerCommand.open();
      return;
    }
    if (opening) return;
    status.hidden = true;
    trigger.setAttribute('aria-busy', 'true');
    opening = (async () => {
      if (document.querySelector('meta[name="go-stats-search-mode"][content="public"]')) {
        window.GO_STATS_DATA_MODE = 'public';
      }
      await Promise.all(dependencies.slice(0, 5).map(load));
      await load(dependencies[5]);
      if (!window.GoViewerCommand) throw new Error('search');
      window.removeEventListener('keydown', shortcut);
      trigger.removeEventListener('click', openSearch);
      window.GoViewerCommand.open();
    })().catch(() => {
      status.textContent = '搜索未能打开，请重试';
      status.hidden = false;
    }).finally(() => {
      opening = null;
      trigger.removeAttribute('aria-busy');
    });
  }
  function shortcut(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey ||
        document.querySelector('dialog[open],.modal-overlay.open')) return;
    const modK = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k';
    const slash = ['/', '／'].includes(event.key) && !event.ctrlKey && !event.metaKey &&
      !(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable],[role="textbox"]'));
    if (!modK && !slash) return;
    event.preventDefault();
    openSearch();
  }
  trigger.addEventListener('click', openSearch);
  if (heroTrigger) heroTrigger.addEventListener('click', openSearch);
  window.addEventListener('keydown', shortcut);
})();
