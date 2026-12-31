/* 赛事页沿用对局详情弹窗，其他页面按需创建看谱弹窗。
   首次打开棋盘时再加载样式和脚本，保留普通链接的新标签跳转行为。 */
(function () {
  'use strict';

  const archive = new URL('tournaments.html', location.href);
  const SGF_SCRIPTS = [
    'viewer-sgf-engine.42e3a17b6d482f3e.js',
    'viewer-sgf-trial.507862bd716f00cb.js',
    'viewer-sgf-find.2922ca19e326b90f.js',
    'viewer-sgf.210e144c2c9ed554.js',
  ];
  let openSequence = 0;

  let stylesheet;
  function ensureStylesheet(href) {
    if (stylesheet) return stylesheet;
    const url = window.GoViewerUI.assetUrl(href);
    if ([...document.styleSheets].some(sheet => sheet.href === url)) return Promise.resolve();
    stylesheet = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      link.onload = resolve;
      link.onerror = () => {
        stylesheet = null;
        link.remove();
        reject(new Error('棋谱样式加载失败。'));
      };
      document.head.appendChild(link);
    });
    return stylesheet;
  }

  async function ensureSgfAssets() {
    await Promise.all([
      ensureStylesheet('viewer-sgf.5e67fcd4c6814735.css'),
      window.GoViewerUI.loadScripts(SGF_SCRIPTS.slice(0, -1)),
    ]);
    await window.GoViewerUI.loadScripts(SGF_SCRIPTS.slice(-1));
    if (typeof window.GoViewerSgf?.openMatch !== 'function' || window.GoViewerSgf.lazy) {
      throw new Error('棋谱组件初始化失败。');
    }
    return window.GoViewerSgf;
  }

  // Tournament details already own a dialog. Keep info and keyboard tabs
  // usable before the first board request, even if the download fails.
  const existing = document.getElementById('matchDialog');
  if (existing) {
    if (window.GO_STATS_DATA_MODE !== 'public' || window.GoViewerSgf) return;
    const info = document.getElementById('matchTabInfo');
    const tab = document.getElementById('matchTabSgf');
    const tabs = window.GoViewerUI.tabs(document.getElementById('matchTabs'), {
      manual: true,
      onActivate: button => window.GoViewerSgf.selectTab(button === tab ? 'sgf' : 'info'),
    });
    let games = [], sequence = 0, pending;
    function update(next) {
      ++sequence;
      games = next || [];
      tab.hidden = !games.length;
      tab.textContent = games.some(g => g.sgf?.present || g.has_sgf) && !window.GoViewerSpoiler?.isHidden?.()
        ? '棋谱 · 已关联' : '棋谱';
      tabs.set(info);
    }
    function request(action, id) {
      if (!games.length || !existing.open) return;
      const ticket = ++sequence;
      tab.textContent = '加载中…';
      pending ??= ensureSgfAssets().then(sgf => {
        existing.removeEventListener('click', openGame);
        if (existing.open) sgf.updateMatchDialog(games);
        return sgf;
      }).finally(() => { pending = null; });
      return pending.then(sgf => {
        if (ticket === sequence && existing.open) sgf[action](id);
      }).catch(() => {
        if (ticket === sequence && existing.open) tab.textContent = '棋谱加载失败，重试';
      });
    }
    function openGame(event) {
      const button = event.target.closest('[data-sgf-open]');
      if (button) request('openMatch', button.dataset.sgfOpen);
    }
    existing.addEventListener('click', openGame);
    window.GoViewerSgf = {
      lazy: true, matchTabs: tabs, updateMatchDialog: update, syncGames: update,
      reset: () => update([]),
      selectTab: (name, id) => name === 'sgf' ? request('openMatch', id) : update(games),
      openMatch: id => request('openMatch', id),
      openStudy: id => request('openStudy', id),
    };
    return;
  }

  function ensureDialog() {
    let dialog = document.getElementById('matchDialog');
    if (dialog) return dialog;
    if (!document.body) return null;
    document.body.insertAdjacentHTML('beforeend', `
      <dialog id="matchDialog" class="match-dialog match-dialog--sgf-only" aria-labelledby="matchDialogTitle">
        <div class="modal-header">
          <h3 id="matchDialogTitle">棋谱浏览</h3>
          <div class="sgf-host-header-actions">
            <a id="sgfOpenInArchive" class="btn btn-small sgf-host-archive-link" href="tournaments.html" hidden>在赛事页打开</a>
            <form method="dialog"><button class="close-btn" aria-label="关闭棋谱">${window.GoViewerIcons.svg('x')}</button></form>
          </div>
        </div>
        <div class="match-tabs" id="matchTabs" role="tablist" hidden>
          <button class="match-tab" id="matchTabInfo" type="button" role="tab" aria-selected="false" aria-controls="matchDialogBody" hidden>对局资料</button>
          <button class="match-tab active" id="matchTabSgf" type="button" role="tab" aria-selected="true" aria-controls="sgfPanel">棋谱</button>
        </div>
        <div id="matchDialogBody" class="modal-body" role="tabpanel" aria-labelledby="matchTabInfo" hidden></div>
        <div id="sgfPanel" class="sgf-panel" role="tabpanel" aria-labelledby="matchTabSgf"></div>
      </dialog>`);
    dialog = document.getElementById('matchDialog');
    if (dialog) {
      dialog.addEventListener('close', () => {
        if (!dialog.open && window.GoViewerSgf?.reset) {
          window.GoViewerSgf.reset();
        }
      });
    }
    return dialog;
  }

  function extractMatchInfo(link) {
    const rawHref = link.getAttribute('href') || '';
    if (!rawHref) return null;
    try {
      const url = new URL(rawHref, location.href);
      if (url.origin !== archive.origin || url.pathname !== archive.pathname) return null;
      const matchId = url.searchParams.get('match') || '';
      const tab = url.searchParams.get('tab') || '';
      if (!matchId || (tab !== 'sgf' && link.dataset.sgfLink !== '1')) return null;
      return {matchId, href: rawHref};
    } catch (_) {
      return null;
    }
  }

  function inferTitle(link) {
    const row = link.closest('tr');
    if (row) {
      const edition = row.querySelector('.player-games-edition a, td[data-label="赛事／届次"] a')?.textContent?.trim() || '';
      const round = row.querySelector('td[data-label="轮次"]')?.textContent?.trim() || '';
      const parts = [edition, round].filter(Boolean);
      if (parts.length) return `棋谱 · ${parts.join(' · ')}`;
    }
    const label = link.getAttribute('aria-label') || link.getAttribute('title') || '';
    return label ? `棋谱 · ${label}` : '棋谱浏览';
  }

  function openInPlace(matchId, href, title) {
    const dialog = ensureDialog();
    if (!dialog) return false;
    const sequence = ++openSequence;
    const titleEl = document.getElementById('matchDialogTitle');
    if (titleEl) titleEl.textContent = title || '棋谱浏览';
    const archiveLink = document.getElementById('sgfOpenInArchive');
    if (archiveLink) {
      archiveLink.href = href || 'tournaments.html';
      archiveLink.hidden = !href;
    }
    const sgf = window.GoViewerSgf;
    if (typeof sgf?.openMatch === 'function') {
      if (!dialog.open) sgf.openDialog();
      sgf.openMatch(matchId);
      return true;
    }
    const panel = document.getElementById('sgfPanel');
    if (panel) panel.innerHTML = '<p class="sgf-loading" role="status">正在加载棋谱组件…</p>';
    if (!dialog.open) dialog.showModal();
    ensureSgfAssets().then(loaded => {
      if (!dialog.open || sequence !== openSequence) return;
      loaded.openMatch(matchId);
    }).catch(() => {
      if (!dialog.open || sequence !== openSequence || !panel) return;
      panel.innerHTML = '<p class="sgf-message error" role="alert">棋谱组件加载失败。<a class="btn btn-small">在赛事页打开</a></p>';
      panel.querySelector('a').setAttribute('href', href || 'tournaments.html');
    });
    return true;
  }

  // 同步挂载 #matchDialog，确保紧随其后加载的 viewer-sgf.js 能直接绑定节点。
  ensureDialog();

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    const link = event.target instanceof Element ? event.target.closest('a[href*="tab=sgf"], a[data-sgf-link="1"]') : null;
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    if (link.dataset.favoriteGame) return;
    const info = extractMatchInfo(link);
    if (!info) return;
    if (openInPlace(info.matchId, info.href, inferTitle(link))) {
      event.preventDefault();
    }
  });
})();
