/* 对手交锋页面图片导出：支持逐局交锋与番棋记录、桌面/手机统一规范宽版排版、
 * 多页范围切换（上限 200 条）、净化交互控件，并自动附带品牌水印。
 */
(function () {
  'use strict';

  const MAX_ALL_ITEMS = 200;
  const $ = id => document.getElementById(id);
  const spoilersHidden = () => document.body.dataset.spoiler === 'hidden';
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  function download(blob, filename) {
    if (spoilersHidden()) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  }

  function sanitizeFilename(name) {
    return String(name || '对手交锋').replace(/[<>:"/\\|?*\x00-\x1f\s]+/g, '_');
  }

  async function inlineImages(root) {
    const cache = new Map();
    async function asDataUrl(src) {
      const embedded = window.GO_EXPORT_FLAGS?.[src];
      if (embedded) return embedded;
      const response = await fetch(src);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const ct = response.headers.get('content-type') || '';
      if (ct.includes('svg') || src.toLowerCase().endsWith('.svg')) {
        const text = await response.text();
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
      }
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    }
    await Promise.all([...root.querySelectorAll('img')].map(async img => {
      const src = img.getAttribute('src');
      if (!src || src.startsWith('data:')) return;
      if (!cache.has(src)) {
        cache.set(src, asDataUrl(src).catch(() => ''));
      }
      const dataUrl = await cache.get(src);
      if (dataUrl) {
        img.setAttribute('src', dataUrl);
        img.removeAttribute('srcset');
      } else {
        img.remove();
      }
    }));
  }

  function cleanInteractive(root) {
    root.querySelectorAll('a').forEach(link => {
      link.removeAttribute('href');
      link.removeAttribute('target');
      link.removeAttribute('rel');
    });
    root.querySelectorAll('[tabindex], [role="button"], [aria-expanded], [aria-controls]').forEach(el => {
      el.removeAttribute('tabindex');
      if (el.getAttribute('role') === 'button') el.removeAttribute('role');
      el.removeAttribute('aria-expanded');
      el.removeAttribute('aria-controls');
    });
  }

  function cloneSummarySection() {
    const source = $('h2hSummary');
    if (!source) return null;
    const copy = source.cloneNode(true);
    copy.querySelectorAll('.h2h-player-change, .h2h-picker, .h2h-swap, .h2h-method, .h2h-trend-link').forEach(el => el.remove());
    const footer = copy.querySelector('.h2h-summary-footer');
    if (footer && !footer.children.length && !footer.textContent.trim()) footer.remove();
    const details = copy.querySelector('#h2hSummaryDetails');
    if (details) details.hidden = false;
    const score = copy.querySelector('#h2hScore');
    if (score) score.hidden = false;
    // Pseudo-elements are not included in the serialized foreignObject snapshot.
    const share = copy.querySelector('.h2h-score-share');
    if (share) {
      const divider = document.createElement('span');
      divider.textContent = '·';
      divider.setAttribute('aria-hidden', 'true');
      share.before(divider);
    }
    cleanInteractive(copy);
    return copy;
  }

  function cloneColorsSection() {
    const source = $('h2hColors');
    if (!source || !source.innerHTML.trim()) return null;
    const copy = source.cloneNode(true);
    copy.querySelectorAll('.h2h-split').forEach(el => el.remove());
    cleanInteractive(copy);
    return copy;
  }

  function buildListSection(options, listHtml) {
    const section = document.createElement('section');
    section.className = 'h2h-card h2h-list h2h-export-list';
    const heading = document.createElement('h2');
    heading.className = 'h2h-export-list-title';
    heading.textContent = options.listHeading;
    if (options.listSub) {
      const small = document.createElement('small');
      small.textContent = options.listSub;
      heading.append(' ', small);
    }
    section.append(heading);
    const body = document.createElement('div');
    body.innerHTML = listHtml;

    // 逐局表：移除 mobile-game-table 以解除窄屏卡片媒体查询，并移除整列「操作」（含棋谱／查看赛事）。
    body.querySelectorAll('.h2h-games-table').forEach(table => {
      table.classList.remove('mobile-game-table');
      table.querySelectorAll('thead tr').forEach(tr => {
        const last = tr.lastElementChild;
        if (last && last.textContent.trim() === '操作') last.remove();
      });
      table.querySelectorAll('td.h2h-actions').forEach(td => td.remove());
      table.querySelectorAll('tr.h2h-review-row td[colspan]').forEach(td => td.setAttribute('colspan', '6'));
      if (window.GoStatsDataClient?.isPublic) {
        table.querySelectorAll('.h2h-badge-protect, tr.h2h-review-row').forEach(el => el.remove());
      }
    });

    // 番棋记录：移除卡片底部的「棋谱」「查看逐局交锋」操作栏。
    body.querySelectorAll('.h2h-series-actions').forEach(el => el.remove());
    cleanInteractive(body);
    section.append(body);
    return section;
  }

  function cloneNotesSection() {
    const source = $('h2hNotes');
    if (!source || !source.innerHTML.trim()) return null;
    const noteText = source.querySelector('.h2h-section-note')?.textContent?.trim() || '';
    const items = source.querySelectorAll('.h2h-note-list li');
    if (!noteText && !items.length) return null;
    const copy = source.cloneNode(true);
    cleanInteractive(copy);
    return copy;
  }

  async function renderPng({payload, state, selected, scopeMode, filterTags, renderListHtml, fetchAllItems, isCurrent}) {
    await document.fonts?.ready;
    if (!isCurrent()) return false;

    let listHtml = '';
    let listCount = (payload.items || []).length;
    const totalCount = payload.pagination?.total || listCount;
    const isSeries = state.view === 'series';
    const unit = isSeries ? '场番棋' : '局';

    if (selected.list) {
      if (scopeMode === 'all' && (payload.pagination?.pages || 1) > 1) {
        const allItems = await fetchAllItems(payload, MAX_ALL_ITEMS);
        if (!isCurrent()) return false;
        listCount = allItems.length;
        listHtml = renderListHtml(allItems, payload);
      } else {
        listHtml = renderListHtml(payload.items || [], payload);
      }
    }

    const nameA = payload.players?.a?.name_zh || state.a || '';
    const nameB = payload.players?.b?.name_zh || state.b || '';
    const frame = document.createElement('div');
    frame.className = 'h2h-export-frame';
    frame.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');

    const header = document.createElement('header');
    header.className = 'h2h-export-header';
    const title = document.createElement('h1');
    title.textContent = `${nameA} vs ${nameB} · 对手交锋`;
    header.append(title);
    const meta = document.createElement('p');
    meta.className = 'h2h-export-meta';
    const {tags, list} = filterTags;
    const listOnly = !selected.summary && !selected.colors;
    const scope = listOnly ? tags.concat(list) : tags;
    const fallback = isSeries && listOnly ? '全部番棋' : '全部对局';
    meta.textContent = '筛选范围：' + (scope.join(' · ') || fallback);
    if (!listOnly && list.length) meta.textContent += '　仅列表：' + list.join(' · ');
    header.append(meta);
    frame.append(header);

    if (selected.summary) {
      const summaryNode = cloneSummarySection();
      if (summaryNode) frame.append(summaryNode);
    }
    if (selected.colors) {
      const colorsNode = cloneColorsSection();
      if (colorsNode) frame.append(colorsNode);
    }
    if (selected.list && listHtml) {
      const pages = payload.pagination?.pages || 1;
      const listSub = pages > 1 && scopeMode !== 'all'
        ? `第 ${payload.pagination.page} / ${pages} 页 · 本页 ${listCount} ${unit}（共 ${totalCount} ${unit}）`
        : `共 ${listCount} ${unit}`;
      frame.append(buildListSection({
        listHeading: isSeries ? '番棋记录' : '逐局交锋',
        listSub,
      }, listHtml));
    }
    const notesNode = cloneNotesSection();
    if (notesNode) frame.append(notesNode);

    const forceLight = Boolean(window.GoViewerPrefs?.get?.()?.exportLight);
    document.body.append(frame);
    if (forceLight) document.body.classList.add('export-force-light');

    let snapshot, width, height, fontFamilies, bg;
    try {
      await nextFrame();
      const missingWidth = Math.max(0, ...[...frame.querySelectorAll('.h2h-table-wrap')]
        .map(wrap => wrap.scrollWidth - wrap.clientWidth));
      if (missingWidth > 0) {
        frame.style.width = `${Math.min(1280, frame.offsetWidth + missingWidth + 8)}px`;
        await nextFrame();
      }

      const bodyStyle = getComputedStyle(document.body);
      bg = bodyStyle.getPropertyValue('--bg-primary').trim() || bodyStyle.backgroundColor || 'rgb(246, 245, 242)';
      fontFamilies = [
        bodyStyle.getPropertyValue('--font-ui').trim() || bodyStyle.fontFamily,
        bodyStyle.getPropertyValue('--font-display').trim(),
      ].filter(Boolean);

      const frameWidth = Math.max(frame.scrollWidth, frame.offsetWidth);
      const watermark = window.GoViewerExportWatermark?.createHtmlFooter?.({
        width: frameWidth,
        forceLight,
        paddingX: 4,
        marginTop: 0,
        hasUpperNote: Boolean(notesNode),
      });
      if (watermark) frame.append(watermark);

      width = Math.max(frame.scrollWidth, frame.offsetWidth);
      height = Math.max(frame.scrollHeight, frame.offsetHeight);

      snapshot = frame.cloneNode(true);
      const {copyElementStyle} = window.GoViewerExportStyle;
      copyElementStyle(frame, snapshot);
      const originals = frame.querySelectorAll('*');
      const copies = snapshot.querySelectorAll('*');
      originals.forEach((source, idx) => copyElementStyle(source, copies[idx]));
      Object.assign(snapshot.style, {position: 'static', left: 'auto', top: 'auto'});
    } finally {
      if (forceLight) document.body.classList.remove('export-force-light');
      frame.remove();
    }

    await inlineImages(snapshot);
    if (!isCurrent()) return false;

    const fontCss = window.GoViewerExportStyle?.embeddedFontCss
      ? await window.GoViewerExportStyle.embeddedFontCss(fontFamilies)
      : '';
    const html = new XMLSerializer().serializeToString(snapshot);
    const defs = fontCss ? `<defs><style>${fontCss}</style></defs>` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
      + `<title>${window.GoViewerModel.escape(`${nameA} 对 ${nameB} 对手交锋`)}</title>${defs}`
      + `<rect width="100%" height="100%" fill="${bg}"/>`
      + `<foreignObject x="0" y="0" width="${width}" height="${height}">${html}</foreignObject></svg>`;

    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('图片生成失败，请稍后重试。'));
    });

    const scale = Math.min(2, 16380 / Math.max(width, height), Math.sqrt(32000000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width * scale));
    canvas.height = Math.max(1, Math.ceil(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器无法生成 PNG 图片。');
    ctx.scale(scale, scale);
    ctx.drawImage(image, 0, 0, width, height);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG 生成失败，请稍后重试。');
    if (!isCurrent()) return false;

    const parts = [`${nameA}_对_${nameB}_对手交锋`, isSeries ? '番棋记录' : ''];
    if (scope.length === 1) parts.push(scope[0]);
    download(blob, sanitizeFilename(parts.filter(Boolean).join('_')) + '.png');
    return true;
  }

  function bind({getPayload, getState, buildFilterTags, renderListHtml, fetchAllItems}) {
    const trigger = $('btnH2hExportPng');
    const dialog = $('h2hExportDialog');
    if (!trigger || !dialog) return {sync() {}};

    const chkSummary = $('h2hExportSummary');
    const chkColors = $('h2hExportColors');
    const chkList = $('h2hExportList');
    const listLabel = $('h2hExportListLabel');
    const scopeGroup = $('h2hExportScopeGroup');
    const radioCurrent = $('h2hExportScopeCurrent');
    const radioAll = $('h2hExportScopeAll');
    const scopeCurrentLabel = $('h2hExportScopeCurrentLabel');
    const scopeAllLabel = $('h2hExportScopeAllLabel');
    const scopeHint = $('h2hExportScopeHint');
    const statusEl = $('h2hExportStatus');
    const confirmBtn = $('btnH2hExportConfirm');

    let busy = false;
    const dialogControl = window.GoViewerUI?.dialog
      ? window.GoViewerUI.dialog(dialog, {backdrop: true})
      : null;

    function syncConfirmDisabled() {
      const anyChecked = Boolean(chkSummary.checked || chkColors.checked || (!chkList.disabled && chkList.checked));
      confirmBtn.disabled = busy || !anyChecked || spoilersHidden();
      if (scopeGroup && !scopeGroup.hidden) {
        const listChecked = !chkList.disabled && chkList.checked;
        radioCurrent.disabled = busy || !listChecked;
        radioAll.disabled = busy || !listChecked || radioAll.dataset.overLimit === '1';
      }
    }

    function syncTrigger() {
      const payload = getPayload();
      const ready = Boolean(payload && payload.players?.a && payload.players?.b);
      trigger.hidden = !ready;
      trigger.disabled = busy || !ready || spoilersHidden();
      if (!ready && dialog.open) dialog.close();
      trigger.title = spoilersHidden() ? '防剧透模式下暂不支持导出图片' : '导出交锋图片（PNG）';
    }

    function populateDialog() {
      const payload = getPayload();
      const state = getState();
      if (!payload) return;
      const isSeries = state.view === 'series';
      const unit = isSeries ? '场' : '局';
      const items = payload.items || [];
      const pagination = payload.pagination || {page: 1, pages: 1, total: items.length};
      const total = pagination.total || items.length;

      chkSummary.checked = true;
      chkColors.checked = true;
      chkList.disabled = items.length === 0;
      chkList.checked = items.length > 0;
      listLabel.textContent = isSeries
        ? (items.length ? `番棋记录（当前共 ${total} 场）` : '番棋记录（暂无）')
        : (items.length ? `逐局交锋列表（共 ${total} 局）` : '逐局交锋列表（暂无）');

      const multiPage = items.length > 0 && pagination.pages > 1;
      scopeGroup.hidden = !multiPage;
      if (multiPage) {
        radioCurrent.checked = true;
        scopeCurrentLabel.textContent = `仅导出当前页（第 ${pagination.page} 页，${items.length} ${unit}）`;
        const overLimit = total > MAX_ALL_ITEMS;
        radioAll.dataset.overLimit = overLimit ? '1' : '0';
        scopeAllLabel.textContent = overLimit
          ? `全部筛选结果（共 ${total} ${unit}，超过单图上限 ${MAX_ALL_ITEMS} ${unit}）`
          : `导出全部筛选结果（共 ${total} ${unit}）`;
        scopeHint.textContent = overLimit
          ? `单图最多导出 ${MAX_ALL_ITEMS} ${unit}；如需导出更多，请按年份或赛事缩小筛选范围。`
          : '自动拉取当前筛选的全部页并合并为一张高清长图。';
      } else {
        radioCurrent.checked = true;
        radioAll.dataset.overLimit = '0';
      }
      statusEl.textContent = '';
      syncConfirmDisabled();
    }

    [chkSummary, chkColors, chkList].forEach(el => el?.addEventListener('change', syncConfirmDisabled));

    trigger.addEventListener('click', () => {
      if (busy || spoilersHidden() || !getPayload()) return;
      populateDialog();
      if (dialogControl) dialogControl.open(trigger);
      else dialog.showModal();
    });

    dialog.addEventListener('cancel', event => {
      if (busy) event.preventDefault();
    });

    confirmBtn.addEventListener('click', async () => {
      const payload = getPayload();
      const state = getState();
      if (busy || !payload || spoilersHidden()) return;
      const selected = {
        summary: chkSummary.checked,
        colors: chkColors.checked,
        list: !chkList.disabled && chkList.checked,
      };
      if (!selected.summary && !selected.colors && !selected.list) return;

      const scopeMode = !scopeGroup.hidden && radioAll.checked ? 'all' : 'current';
      // Every query change invalidates the payload before the next request.
      const isCurrent = () => dialog.open && !spoilersHidden() && getPayload() === payload;

      busy = true;
      confirmBtn.textContent = '生成中…';
      statusEl.textContent = scopeMode === 'all' ? '正在整理全部对局并生成图片…' : '正在生成图片…';
      syncTrigger();
      syncConfirmDisabled();

      try {
        const ok = await renderPng({
          payload,
          state: {...state},
          selected,
          scopeMode,
          filterTags: buildFilterTags(payload, selected),
          renderListHtml,
          fetchAllItems,
          isCurrent,
        });
        if (ok) {
          statusEl.textContent = '已生成 PNG，请在浏览器下载列表查看。';
          if (dialogControl) await dialogControl.requestClose();
          else dialog.close();
        } else {
          statusEl.textContent = '页面状态已变化，请重新导出。';
        }
      } catch (error) {
        console.error('Head-to-head export failed:', error);
        statusEl.textContent = window.GoStatsDataClient?.isPublic
          ? '图片生成失败，请稍后重试。'
          : (error.message || '图片生成失败，请稍后重试。');
      } finally {
        busy = false;
        confirmBtn.textContent = '下载 PNG';
        syncTrigger();
        syncConfirmDisabled();
      }
    });

    // 监听防剧透状态变化，及时更新按钮可用性。
    const spoilerObserver = new MutationObserver(() => {
      syncTrigger();
      syncConfirmDisabled();
    });
    spoilerObserver.observe(document.body, {attributes: true, attributeFilter: ['data-spoiler']});

    syncTrigger();
    return {sync: syncTrigger};
  }

  window.GoH2hExport = {bind, MAX_ALL_ITEMS};
})();
