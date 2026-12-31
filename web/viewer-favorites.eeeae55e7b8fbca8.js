(() => {
  'use strict';
  const key = 'go-stats.favorites.v2';
  const visibilityKey = 'go-stats.show-favorites';
  const starIcon = () => window.GoViewerIcons.svg('star', {className: 'site-action-icon'});
  const labels = {player: '棋手', game: '棋谱', edition: '赛事届次'};
  function player(name, id, system, available) {
    return {type: 'player', id: id || 'name:' + system + ':' + name, name, system,
      playerId: id || '', systems: available ? Object.keys(available) : null};
  }
  function read() {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const saved = JSON.parse(raw);
        return Array.isArray(saved) && saved.every(item => item?.id && Object.hasOwn(labels, item.type)) ? saved : null;
      }
      const old = JSON.parse(localStorage.getItem('go-stats.ratings.favorites.v1') || '[]');
      const unique = new Map();
      for (const item of old) {
        if (!item?.id || !item.name || !item.system) continue;
        const entry = player(item.name, item.id.startsWith(item.system + ':name:') ? '' : item.key, item.system);
        unique.set(entry.id, entry);
      }
      return [...unique.values()];
    } catch { return null; }
  }
  const list = type => (read() || []).filter(item => item.type === type);
  const has = entry => list(entry.type).some(item => entry.id === item.id);
  function toggle(entry) {
    const items = read();
    if (!items) return false;
    const index = items.findIndex(item => item.type === entry.type && item.id === entry.id);
    if (index < 0) items.push(entry);
    else items.splice(index, 1);
    try { localStorage.setItem(key, JSON.stringify(items)); }
    catch { return false; }
    window.dispatchEvent(new Event('go:favorites'));
    return true;
  }
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function bind(button, entry) {
    button.dataset.favoriteAction = '';
    button.dataset.favoriteType = entry.type;
    button.dataset.favoriteId = entry.id;
    button.type = 'button';
    button.onclick = () => {
      if (!toggle(entry)) (button.querySelector('[data-favorite-label]') || button).textContent = '无法保存收藏';
    };
    sync(button);
  }
  function sync(button) {
    const type = button.dataset.favoriteType;
    const active = has({type, id: button.dataset.favoriteId});
    if (type === 'edition') {
      button.innerHTML = starIcon();
      button.title = active ? '取消收藏' : '收藏';
      button.setAttribute('aria-label', '收藏此届赛事');
    } else {
      let label = button.querySelector('[data-favorite-label]');
      const caption = (active ? '已收藏' : '收藏') + labels[type];
      if (!label) {
        button.innerHTML = starIcon() + '<span data-favorite-label></span>';
        label = button.querySelector('[data-favorite-label]');
      }
      if (label) label.textContent = caption;
      button.querySelector('svg[data-icon="star"]')?.setAttribute('fill', active ? 'currentColor' : 'none');
    }
    button.setAttribute('aria-pressed', String(active));
  }
  function href(item) {
    if (item.type === 'player') return item.playerId
      ? 'player.html?id=' + encodeURIComponent(item.playerId)
      : 'ratings.html?' + new URLSearchParams({tab:'trend', system:item.system, players:item.name});
    const p = new URLSearchParams();
    if (item.type === 'edition') p.set('ed', item.id);
    else {
      if (item.edition) p.set('ed', item.edition);
      p.set('view', 'table');
      p.set('match', item.id);
      p.set('tab', 'sgf');
    }
    return 'tournaments.html?' + p;
  }
  function show() {
    const dialog = document.createElement('dialog');
    dialog.className = 'favorites-dialog';
    dialog.setAttribute('aria-label', '我的收藏');
    const head = node('div', '', 'favorites-head');
    const close = node('button', '', 'favorites-close');
    close.setAttribute('aria-label', '关闭');
    close.innerHTML = window.GoViewerIcons.svg('x', {size: 20});
    close.onclick = () => dialog.close();
    head.append(node('h2', '我的收藏'), close);
    const content = node('div', '', 'favorites-content');
    dialog.append(head, content);
    function render() {
      content.replaceChildren();
      for (const [type, title] of Object.entries(labels)) {
        const items = list(type);
        if (!items.length) continue;
        const heading = node('h3', title);
        heading.append(node('span', items.length));
        content.append(heading);
        for (const item of items) {
          const row = node('div', '', 'favorite-row');
          const masked = document.body.dataset.spoiler === 'hidden';
          const a = node('a', masked && type === 'game' ? item.safeName : item.name);
          if (type === 'game') a.dataset.favoriteGame = item.id;
          a.href = href(item) + (masked ? '&spoiler=1' : '');
          const remove = node('button', '取消收藏');
          remove.onclick = () => {
            if (!toggle(item)) remove.textContent = '取消失败';
            else close.focus();
          };
          row.append(a, remove);
          content.append(row);
        }
      }
      if (!content.childElementCount) {
        const empty = node('div', '', 'favorites-empty');
        empty.innerHTML = starIcon();
        empty.append(node('strong', '暂无收藏'), node('span', '收藏的棋手、棋谱和赛事届次会显示在这里'));
        content.append(empty);
      }
    }
    render();
    window.addEventListener('go:favorites', render);
    dialog.onclose = () => {
      window.removeEventListener('go:favorites', render);
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
  }
  function actionsVisible() {
    try { return localStorage.getItem(visibilityKey) !== '0'; }
    catch { return true; }
  }
  function updateVisibility(visible) {
    document.documentElement.toggleAttribute('data-hide-favorite-actions', !visible);
  }
  updateVisibility(actionsVisible());
  function init() {
    const search = document.querySelector('.app-header--global > #btnCommand');
    if (!search || document.getElementById('openFavorites')) return;
    const button = node('button', '', 'btn favorites-trigger');
    button.type = 'button';
    button.id = 'openFavorites';
    button.title = '我的收藏';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-haspopup', 'dialog');
    button.innerHTML = starIcon() + '<span class="header-icon-caption" aria-hidden="true">收藏</span>';
    button.onclick = show;
    search.after(button);

    const advanced = document.getElementById('uiSettingsAdvanced');
    if (!advanced) return;
    const row = node('label', '', 'ui-settings-row');
    const toggleIcon = document.createElement('input');
    toggleIcon.type = 'checkbox';
    toggleIcon.className = 'display-setting-switch';
    toggleIcon.setAttribute('role', 'switch');
    row.append(node('span', '显示收藏按钮', 'ui-settings-label'), toggleIcon);
    advanced.before(row);
    toggleIcon.checked = actionsVisible();
    toggleIcon.onchange = () => {
      updateVisibility(toggleIcon.checked);
      try { localStorage.setItem(visibilityKey, toggleIcon.checked ? '1' : '0'); } catch {}
    };
    window.addEventListener('storage', event => {
      if (event.key === visibilityKey || event.key === null) toggleIcon.checked = actionsVisible();
    });
  }
  window.GoFavorites = {list, player, has, toggle, bind};
  window.addEventListener('go:favorites', () => document.querySelectorAll('[data-favorite-type]').forEach(sync));
  window.addEventListener('storage', event => {
    if (event.key === visibilityKey || event.key === null) updateVisibility(actionsVisible());
    if (event.key === key || event.key === null) window.dispatchEvent(new Event('go:favorites'));
  });
  if (document.readyState !== 'complete') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
