/* 业务编号展示（RECORD_NUMBERING_SPEC.md P4）：前缀字典还原＋待核状态提示。
 *
 * 本地服务按届次读取；离线文件模式保留发布时生成的全量索引：
 *   prefixes[i] + '-' + roundSuffix（+ '-' + matchSuffix）。
 * 索引缺失或离线打开时静默降级，不影响原有按ID的展示与操作。
 */
(function () {
'use strict';

const SOURCE = 'data/numbering_index.js';
const VISIBILITY_KEY = 'go_viewer_show_record_numbers_v1';
const STATUS_LABELS = {
  R: '编号待核', C: '编号冲突待核', K: '容器赛段', S: '编号待复核'
};
const state = { loading: null, data: null, failed: false, editions: new Map(), currentEdition: '' };

function loadLegacyIndex() {
  if (state.data || state.failed) return Promise.resolve(state.data);
  if (state.loading) return state.loading;
  state.loading = new Promise(resolve => {
    if (window.__GO_NUMBERING__) { state.data = window.__GO_NUMBERING__; resolve(state.data); return; }
    const script = document.createElement('script');
    script.src = SOURCE;
    script.async = true;
    script.onload = () => { state.data = window.__GO_NUMBERING__ || null; resolve(state.data); };
    script.onerror = () => { state.failed = true; resolve(null); };
    document.head.appendChild(script);
  });
  return state.loading;
}

function mergeEdition(index) {
  if (!index?.prefixes) return;
  const d = state.data ||= {prefixes: [], editions: {}, rounds: {}, matches: {}, pending: {}, provisional: {}, dims: {}};
  const offset = d.prefixes.length;
  d.prefixes.push(...index.prefixes);
  for (const [id, n] of Object.entries(index.editions || {})) d.editions[id] = offset + n;
  for (const [id, [n, suffix]] of Object.entries(index.rounds || {})) d.rounds[id] = [offset + n, suffix];
  Object.assign(d.matches, index.matches);
  for (const key of ['pending', 'provisional']) {
    for (const [tab, entries] of Object.entries(index[key] || {})) Object.assign(d[key][tab] ||= {}, entries);
  }
  Object.assign(d.dims, index.dims);
  return d;
}

function ensureLoaded(id = state.currentEdition) {
  if (location.protocol === 'file:') return loadLegacyIndex();
  if (window.GoStatsDataClient?.isPublic || !id) return Promise.resolve(state.data);
  if (!state.editions.has(id)) {
    state.editions.set(id, fetch('/api/page-data/edition-numbering?id=' + encodeURIComponent(id), {cache: 'no-store'})
      .then(response => { if (!response.ok) throw new Error('numbering'); return response.json(); })
      .then(index => {
        const data = mergeEdition(index);
        window.dispatchEvent(new CustomEvent('go:numbering-ready', {detail: {id}}));
        return data;
      })
      .catch(() => { state.editions.delete(id); return state.data; }));
  }
  return state.editions.get(id);
}

function prefixOf(index, position) {
  const prefixes = (index && index.prefixes) || [];
  return position === undefined || position === null ? '' : (prefixes[position] || '');
}

function numberFor(table, id) {
  const index = state.data;
  if (!index || !id) return '';
  if (table === 'matches') {
    const entry = (index.matches || {})[id];
    if (!entry) return '';
    const round = (index.rounds || {})[entry[0]];
    if (!round) return '';
    return prefixOf(index, round[0]) + '-' + round[1] + '-' + entry[1];
  }
  if (table === 'rounds') {
    const entry = (index.rounds || {})[id];
    return entry ? prefixOf(index, entry[0]) + '-' + entry[1] : '';
  }
  if (table === 'editions') {
    const position = (index.editions || {})[id];
    return position === undefined ? '' : prefixOf(index, position);
  }
  return '';
}

/* 行内只放编号后缀（M001-G01），完整编号放在 title 与检索接口里，
 * 避免 20 余字符的长串撑破签表列宽。 */
function suffixFor(table, id) {
  const index = state.data;
  if (!index || !id) return '';
  if (table === 'matches') {
    const entry = (index.matches || {})[id];
    return entry ? entry[1] : '';
  }
  if (table === 'rounds') {
    const entry = (index.rounds || {})[id];
    return entry ? entry[1] : '';
  }
  return '';
}

function statusFor(table, id) {
  const index = state.data;
  if (!index || !id) return '';
  const bucket = (index.pending || {})[table === 'matches' ? 'matches'
    : table === 'rounds' ? 'rounds' : 'editions'] || {};
  return STATUS_LABELS[bucket[id]] || '';
}

/* 临时编号：维度不全时的可用前缀＋TMP 占位，供页面临时引用。 */
function provisionalFor(table, id) {
  const index = state.data;
  if (!index || !id) return '';
  const key = table === 'matches' ? 'matches' : table === 'rounds' ? 'rounds' : 'ties';
  return ((index.provisional || {})[key] || {})[id] || '';
}

function badge(text, pending) {
  const span = document.createElement('span');
  span.className = 'numbering-badge' + (pending ? ' numbering-pending' : '') + (pending === false ? '' : '');
  span.textContent = text;
  return span;
}

function applyTitle(source, target, visible) {
  const {numberingTitle, numberingOriginalTitle} = source.dataset || {};
  if (!numberingTitle) return;
  if (visible) target.setAttribute('title', numberingTitle);
  else if (target.getAttribute('title') === numberingTitle) {
    if (numberingOriginalTitle === undefined) target.removeAttribute('title');
    else target.setAttribute('title', numberingOriginalTitle);
  }
}

function rememberTitle(node, number, provisional, pending) {
  if (node.hasAttribute('title')) node.dataset.numberingOriginalTitle = node.getAttribute('title');
  node.dataset.numberingTitle = number || (provisional ? provisional + '（临时编号，待补维度）' : pending);
  applyTitle(node, node, document.body.hasAttribute('data-show-record-numbers'));
}

function initVisibility() {
  const checkbox = document.getElementById('settingShowRecordNumbers');
  if (!checkbox) return;
  const update = () => {
    document.body.toggleAttribute('data-show-record-numbers', checkbox.checked);
    document.querySelectorAll('[data-numbering-title]').forEach(node => applyTitle(node, node, checkbox.checked));
    window.dispatchEvent(new CustomEvent('go:numbering-decorated', {detail: {root: document}}));
  };
  try { checkbox.checked = localStorage.getItem(VISIBILITY_KEY) === '1'; } catch (_) {}
  if (checkbox.checked) update();
  checkbox.addEventListener('change', () => {
    try { localStorage.setItem(VISIBILITY_KEY, checkbox.checked ? '1' : '0'); } catch (_) {}
    update();
    if (checkbox.checked) ensureLoaded().then(() => decorate(document));
  });
}

function decorate(root) {
  if (!state.data || !root || !root.querySelectorAll) return false;
  let changed = false;
  root.querySelectorAll('[data-match-id]:not([data-numbering])').forEach(node => {
    const id = node.getAttribute('data-match-id');
    const number = numberFor('matches', id);
    const provisional = provisionalFor('matches', id);
    const pending = statusFor('matches', id);
    const label = number || provisional || pending;
    if (!label) return;
    node.setAttribute('data-numbering', number ? 'number' : (provisional ? 'provisional' : 'pending'));
    rememberTitle(node, number, provisional, pending);
    const short = number ? suffixFor('matches', id) : (provisional ? provisional.split('-TMP-')[1] ? 'TMP-' + provisional.split('-TMP-')[1] : provisional : pending);
    if (node.tagName === 'TR') {
      // 对阵图首轮行首格固定容纳国旗与棋手名，不再追加内联徽标以免溢成多余省略号；完整编号保留在行 title。
      if (node.classList.contains('wiki-r1-row')) return;
      // 表格行不直接插入 span（会破坏表格结构），放进首个单元格末尾。
      const cell = node.querySelector('td, th');
      if (cell) { cell.appendChild(styledBadge(short, number, provisional)); changed = true; }
      return;
    }
    if (node.tagName === 'BUTTON' || node.children.length === 0) {
      node.appendChild(styledBadge(short, number, provisional));
      changed = true;
    }
  });
  // 轮次标题行显示完整编号（块级小字，可换行，不撑破签表列宽）。
  root.querySelectorAll('[data-object-table="rounds"][data-object-id]:not([data-numbering])')
    .forEach(node => {
      const id = node.getAttribute('data-object-id');
      const number = numberFor('rounds', id);
      const provisional = provisionalFor('rounds', id);
      const pending = statusFor('rounds', id);
      if (!number && !provisional && !pending) return;
      node.setAttribute('data-numbering', number ? 'number' : (provisional ? 'provisional' : 'pending'));
      rememberTitle(node, number, provisional, pending);
      const line = styledBadge(number || provisional || pending, number, provisional);
      line.classList.add('numbering-round');
      node.appendChild(line);
      changed = true;
    });
  if (changed) {
    window.dispatchEvent(new CustomEvent('go:numbering-decorated', { detail: { root } }));
  }
  return changed;
}

/* 三种状态：正式编号（默认样式）／临时编号（虚线）／待核（黄色提示）。 */
function styledBadge(text, number, provisional) {
  const element = badge(text, !number && !provisional);
  if (!number && provisional) {
    element.classList.remove('numbering-pending');
    element.classList.add('numbering-temp');
  }
  return element;
}

function observe() {
  let timer = null;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; decorate(document); }, 150);
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}

function search(query, limit) {
  return fetch('/api/numbering?q=' + encodeURIComponent(query || '') +
               '&limit=' + encodeURIComponent(limit || 20))
    .then(response => (response.ok ? response.json() : null))
    .catch(() => null);
}

function dimsForRound(id) {
  const index = state.data;
  if (!index || !id) return null;
  const entry = (index.rounds || {})[id];
  if (!entry) return null;
  const parts = String(entry[1]).split('-');
  return { phase: parts[0], roundCode: parts[parts.length - 1], segments: parts };
}

function dimensionOptions(phase, code) {
  const dims = (state.data && state.data.dims) || {};
  const label = (table, value) => (dims[table] || {})[value] || value;
  return {
    phase: label('phases', phase),
    roundCode: label('round_codes', code)
  };
}

window.GoNumbering = { ensureLoaded, numberFor, suffixFor, statusFor, provisionalFor, dimsForRound, applyTitle,
                       dimensionOptions, decorate, search, roundIds: () => Object.keys(state.data?.rounds || {}) };

function init() {
  initVisibility();
  if (window.GoStatsDataClient?.isPublic) return;
  observe();
  if (window.__GO_NUMBERING__) {
    state.data = window.__GO_NUMBERING__;
    decorate(document);
  }
  if (location.protocol === 'file:') {
    ensureLoaded().then(() => decorate(document));
  } else {
    window.addEventListener('go:edition-changed', event => {
      state.currentEdition = event.detail?.id || '';
      if (document.body.hasAttribute('data-show-record-numbers')) {
        ensureLoaded().then(() => decorate(document));
      }
    });
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();
