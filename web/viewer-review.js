/* Source/verification details and the review workspace: edit, re-check, confirm or defer. */
(function () {
  const M = window.GoViewerModel, E = M.escape;
  const indexList = window.TOURNAMENTS_INDEX || [];
  const editionLabel = id => {
    const list = window.TOURNAMENTS_INDEX || indexList;
    let item = id && list.find(entry => entry.id === id);
    if (!item && id && window.ALL_TOURNAMENTS_DATA?.[id]) {
      const data = window.ALL_TOURNAMENTS_DATA[id];
      item = {
        tournament_short: data.tournament_short || data.tournament_name || '',
        edition_number: data.edition_number ?? null,
        year: data.year ?? null,
      };
    }
    if (!item && id && typeof items !== 'undefined') {
      const hit = items.find(entry => entry.edition_id === id);
      if (hit?.tournament_short) return `${hit.tournament_short} ${M.editionLabel(hit)}`.trim();
    }
    return item ? `${item.tournament_short} ${M.editionLabel(item)}` : (id || '');
  };
  const formatTime = value => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) || /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : date.toLocaleString('zh-CN', {hour12: false});
  };
  async function api(path, options = {}) {
    const headers = new Headers(options.headers); headers.set('X-Viewer-Compact', 'players-v1');
    const response = await fetch(path, {cache: 'no-store', ...options, headers});
    let data;
    try { data = await response.json(); } catch (_) { throw new Error('请通过 start_viewer.bat 打开查看器。'); }
    if (!response.ok) { const error = new Error(data.error || '读取失败。'); error.status = response.status; error.data = data; throw error; }
    return data;
  }
  function token() { return window.GoViewerEditor?.metadata?.()?.token || ''; }
  function renderInfo(data) {
    const sources = data.sources || [];
    const pending = data.pending || [];
    return `<div class="review-info">
      <div class="review-info-head"><strong>来源与核查</strong><span>${E(data.label || '')}</span></div>
      <dl class="review-info-list">
        <dt>来源</dt><dd>${sources.length ? sources.map(source =>
          `${source.url ? `<a href="${E(source.url)}" target="_blank" rel="noopener noreferrer">${E(source.label)}</a>` : E(source.label)}${source.date ? ` <span class="review-date">${E(formatTime(source.date))}</span>` : ''}`
        ).join('<br>') : '<span class="review-missing">未记录</span>'}</dd>
        <dt>核查时间</dt><dd>${data.verified_at ? E(formatTime(data.verified_at)) : '<span class="review-missing">未记录</span>'}</dd>
        <dt>待核原因</dt><dd>${pending.length ? pending.map(reason =>
          `<div class="review-reason"><span class="review-badge review-${E(reason.type)}">${E(reason.label)}</span>${reason.detail ? ' ' + E(reason.detail) : ''}${reason.resolution ? ` · <span class="review-resolution">${E(reason.resolution.action === 'deferred' ? '暂缓' : '已核实')}</span> ${E(reason.resolution.note || '')}` : ''}</div>`
        ).join('') : '无待核记录'}</dd>
      </dl>
      ${data.preserved?.locked ? `<p class="review-preserved-note"><strong>用户指定保留：</strong>${E(data.preserved.reason || '该记录已锁定')}；不纳入纠错。</p>` : ''}
    </div>`;
  }
  async function infoInto(target, table, id) {
    const element = typeof target === 'string' ? document.getElementById(target) : target;
    if (!element) return;
    element.innerHTML = '<p class="review-loading">正在读取来源与核查信息…</p>';
    try { element.innerHTML = renderInfo(await api(`/api/review/${encodeURIComponent(table)}/${encodeURIComponent(id)}`)); }
    catch (error) { element.innerHTML = `<p class="review-loading">核查信息读取失败：${E(error.message)}</p>`; }
  }
  function open(table, id, title) {
    const dialog = document.getElementById('reviewInfoDialog');
    document.getElementById('reviewInfoTitle').textContent = title || '来源与核查';
    infoInto(document.getElementById('reviewInfoBody'), table, id);
    if (!dialog.open) dialog.showModal();
    document.getElementById('reviewInfoClose').focus();
  }

  let items = [], activeItem = null, activeKey = '', loadSeq = 0, detailSeq = 0, currentTotal = 0;
  const list = document.getElementById('reviewList');
  const detail = document.getElementById('reviewDetail');
  const status = document.getElementById('reviewStatus');
  const preservedSection = document.getElementById('reviewPreserved');
  function keyOf(item) { return `${item.type}|${item.table}|${item.id}`; }
  function playerName(id) {
    if (!id) return '未载';
    const player = (window.PLAYERS_DATA || []).find(p => p.id === id);
    return player ? player.name_zh : id;
  }
  function valueOf(key, value) {
    if (value === null || value === undefined || value === '') return '<span class="review-missing">未载</span>';
    if (key.endsWith('_id')) return E(playerName(value));
    return E(String(value));
  }
  function renderPreserved(preserved) {
    if (!preserved?.length) { preservedSection.innerHTML = ''; return; }
    preservedSection.innerHTML = `<h4>用户指定保留（${preserved.length}项，排除纠错）</h4>
      <p class="editor-help">以下记录按保留政策锁定，不计入待修正数量，也不会被核查清单要求改写。</p>
      <div class="review-preserved-list">${preserved.map(item => `<button type="button" class="review-preserved-item" data-review-preserved="${E(keyOf(item))}" data-review-table="${E(item.table)}" data-review-id="${E(item.id)}" data-review-type="${E(item.type)}" data-review-edition="${E(item.edition_id || '')}">
        <span>${E(item.label)}</span><small>${E(item.detail)}</small></button>`).join('')}</div>`;
  }
  function renderItems(data, append) {
    const html = (data.items || []).map(item => `<button type="button" class="review-item${activeKey === keyOf(item) ? ' active' : ''}" data-review-key="${E(keyOf(item))}" data-review-table="${E(item.table)}" data-review-id="${E(item.id)}" data-review-type="${E(item.type)}" data-review-edition="${E(item.edition_id || '')}">
      <span class="review-item-main"><strong>${E(item.label)}</strong><small>${E(item.detail)}</small></span>
      <span class="review-item-side">${E(data.types?.find(type => type.key === item.type)?.label || item.type)}
        ${item.edition_id ? `<small>${E(editionLabel(item.edition_id))}</small>` : ''}${item.resolution ? `<small class="review-resolution">${E(item.resolution.action === 'deferred' ? '暂缓' : '已核实')}</small>` : ''}</span>
    </button>`).join('');
    if (!append) list.innerHTML = '';
    if (!html && !append) list.innerHTML = `<div class="review-empty"><p><strong>本筛选下已处理完成。</strong></p><p class="editor-help">可以调整问题类型或届次，继续处理其他记录。</p></div>`;
    if (html) list.insertAdjacentHTML('beforeend', html);
    const more = document.getElementById('reviewMore'); if (more) more.remove();
    if (data.total > data.offset + data.items.length) {
      list.insertAdjacentHTML('beforeend', `<button class="btn review-more" id="reviewMore" type="button">加载更多（已显示 ${data.offset + data.items.length} / ${data.total}）</button>`);
      document.getElementById('reviewMore').onclick = () => loadIssues(false, data.offset + data.items.length, true);
    }
  }
  function renderTypeOptions(data, selected) {
    const select = document.getElementById('reviewType');
    const total = Object.values(data.counts || {}).reduce((sum, value) => sum + value, 0);
    select.innerHTML = `<option value="">全部问题（${total}）</option>` + data.types.map(item => `<option value="${E(item.key)}"${item.key === selected ? ' selected' : ''}>${E(item.label)}（${item.count}）</option>`).join('');
    select.value = data.types.some(item => item.key === selected) ? selected : '';
  }
  async function loadIssues(initial, offset = 0, append = false) {
    const seq = ++loadSeq;
    const type = document.getElementById('reviewType').value;
    const edition = document.getElementById('reviewEdition').value;
    const params = new URLSearchParams({limit: '100', offset: String(offset)});
    if (type) params.set('type', type);
    if (edition) params.set('edition', edition);
    status.textContent = '正在读取待核资料…';
    const scrollTop = list.scrollTop;
    if (!append) list.innerHTML = '<p class="review-loading">正在读取待核记录…</p>';
    try {
      const data = await api('/api/review?' + params.toString());
      if (seq !== loadSeq) return;
      currentTotal = data.total || 0;
      if (!append) { items = data.items; } else { items = items.concat(data.items); }
      renderTypeOptions(data, type);
      document.getElementById('reviewSummary').textContent = `全库待核 ${Object.values(data.counts).reduce((sum, item) => sum + item, 0)} 条 · 保留 ${data.preservedTotal} 项（排除纠错）`;
      renderPreserved(data.preserved);
      renderItems(data, append);
      list.scrollTop = scrollTop;
      status.textContent = data.total ? `当前筛选共 ${data.total} 条；选择一条即可查看原因并直接处理。` : '';
      if (!append && !data.total) showCompletedEmpty();
      if (!append && !activeItem) {
        const first = list.querySelector('.review-item');
        if (first) first.click();
      }
    } catch (error) { status.textContent = error.message; }
  }
  function populateEditions() {
    const select = document.getElementById('reviewEdition');
    if (!select) return;
    const previous = select.value;
    const byId = new Map();
    const put = entry => {
      if (entry && entry.id && !byId.has(entry.id)) byId.set(entry.id, entry);
    };
    for (const item of (window.TOURNAMENTS_INDEX || indexList)) put(item);
    for (const [id, data] of Object.entries(window.ALL_TOURNAMENTS_DATA || {})) {
      if (!data || byId.has(id)) continue;
      put(window.GoStatsBoot?.indexItemFromEdition ? window.GoStatsBoot.indexItemFromEdition(data) : {
        id: data.id || id,
        tournament_id: data.tournament_id || '',
        tournament_short: data.tournament_short || data.tournament_name || '',
        tournament_name: data.tournament_name || data.tournament_short || '',
        edition_number: data.edition_number ?? null,
        year: data.year ?? null,
        seq: data.seq ?? 0,
      });
    }
    const reviewItems = typeof items !== 'undefined' && Array.isArray(items) ? items : [];
    for (const row of reviewItems) {
      const edId = row?.edition_id || row?.context?.edition_id;
      if (edId && !byId.has(edId)) {
        put({
          id: edId,
          tournament_short: row.tournament_short || row.context?.tournament_short || edId,
          edition_number: row.edition_number ?? row.context?.edition_number ?? null,
          year: row.year ?? row.context?.year ?? null,
          seq: 0,
        });
      }
    }
    if (preservedSection) {
      for (const el of preservedSection.querySelectorAll('[data-edition-id]')) {
        const edId = el.dataset.editionId;
        if (edId && !byId.has(edId)) {
          put({id: edId, tournament_short: el.dataset.tournamentShort || edId, edition_number: null, year: null, seq: 0});
        }
      }
    }
    const editions = [...byId.values()].sort((a, b) => (a.year || 0) - (b.year || 0) || (a.seq || 0) - (b.seq || 0));
    select.innerHTML = '<option value="">全部届次</option>' + editions.map(item => `<option value="${E(item.id)}">${E(item.tournament_short)} ${E(M.editionLabel(item))}${item.edition_number != null ? `（${item.year}）` : ''}</option>`).join('');
    if (previous && byId.has(previous)) select.value = previous;
  }
  async function openIssues() {
    populateEditions();
    if (!document.getElementById('reviewDialog').open) document.getElementById('reviewDialog').showModal();
    await loadIssues(true, 0);
    document.getElementById('reviewType').focus();
  }
  // 处理完成后的空状态：说明筛选结果已清空，并给出调整筛选的入口。
  function showCompletedEmpty() {
    activeItem = null; activeKey = '';
    detail.innerHTML = `<div class="review-placeholder review-completed">
      <p><strong>本筛选下已处理完成。</strong></p>
      <p class="editor-help">可以调整问题类型或届次继续，或关闭工作区。</p>
      <div class="review-empty-actions">
        <button class="btn" id="reviewClearFilter" type="button">清空筛选</button>
        <button class="btn" id="reviewEmptyClose" type="button">关闭工作区</button>
      </div>
    </div>`;
    document.getElementById('reviewClearFilter')?.addEventListener('click', () => {
      document.getElementById('reviewType').value = '';
      document.getElementById('reviewEdition').value = '';
      loadIssues(false, 0);
    });
    document.getElementById('reviewEmptyClose')?.addEventListener('click', () => document.getElementById('reviewDialog').close());
    document.getElementById('reviewClearFilter')?.focus();
  }
  // 原位置相邻项：优先下一条，其次上一条；没有相邻项时进入“已处理完成”。
  function neighborKey() {
    const index = items.findIndex(candidate => keyOf(candidate) === activeKey);
    if (index < 0) return null;
    if (items[index + 1]) return keyOf(items[index + 1]);
    if (items[index - 1]) return keyOf(items[index - 1]);
    return null;
  }
  function selectByKey(key, {focus = true} = {}) {
    if (!key) return false;
    const button = [...list.querySelectorAll('.review-item')].find(itemButton => itemButton.dataset.reviewKey === key);
    if (!button) return false;
    button.click();
    if (focus) button.focus();
    return true;
  }
  // 修改历史撤销后由 GoViewerEditor 调用：同步数量、选中项和焦点。
  async function refresh() {
    const dialog = document.getElementById('reviewDialog');
    if (!dialog?.open) return;
    const key = activeKey;
    await loadIssues(false, 0);
    if (key && selectByKey(key)) return;
    if (!list.querySelector('.review-item')) showCompletedEmpty();
  }
  async function loadDetail(item) {
    const seq = ++detailSeq;
    activeItem = item; activeKey = keyOf(item);
    list.querySelectorAll('.review-item').forEach(button => button.classList.toggle('active', button.dataset.reviewKey === activeKey));
    delete detail.dataset.editorReady;
    delete detail.dataset.actionsReady;
    detail.scrollTop = 0;
    detail.innerHTML = '<p class="review-loading">正在读取待核原因、当前数据与来源…</p>';
    try {
      const [info, recordData] = await Promise.all([
        api(`/api/review/${encodeURIComponent(item.table)}/${encodeURIComponent(item.id)}`),
        api(`/api/records/${encodeURIComponent(item.table)}/${encodeURIComponent(item.id)}`)
      ]);
      if (seq !== detailSeq) return;
      const locked = info.preserved?.locked;
      const reasons = info.pending || [];
      const fields = info.fields || recordData.fields || [];
      const issueFields = new Set(item.issue_fields || []);
      const focusLabels = (info.issue_fields?.[item.type] || item.issue_fields || []);
      const contextBits = [info.context?.edition_id ? editionLabel(info.context.edition_id) : '', info.context?.round_name || '', info.label].filter(Boolean);
      const resolution = item.resolution || null;
      const positionIndex = items.findIndex(candidate => keyOf(candidate) === activeKey) + 1;
      const positionHtml = positionIndex > 0 && currentTotal
        ? `<span class="review-position">第 ${positionIndex} / ${currentTotal} 项</span>` : '';
      detail.innerHTML = `<div class="review-detail-head">
          <div><strong>${E(info.label)}</strong><div class="review-detail-context">${E([...new Set(contextBits)].join(' · '))}</div></div>
          ${positionHtml}
          <span class="review-badge review-${E(item.type)}">${E(reasons.find(reason => reason.type === item.type)?.label || item.type)}</span>
        </div>
        <section class="review-detail-block"><h4>触发原因</h4>${reasons.length ? reasons.map(reason => `<div class="review-reason ${reason.type === item.type ? 'review-reason-active' : ''}"><span class="review-badge review-${E(reason.type)}">${E(reason.label)}</span>${reason.detail ? ' ' + E(reason.detail) : ''}${reason.resolution ? ` · ${E(reason.resolution.action === 'deferred' ? '已暂缓' : '已核实')}：${E(reason.resolution.note || '')}` : ''}</div>`).join('') : '<p class="editor-help">当前已没有待核原因，可能已在别处修正。</p>'}</section>
        <section class="review-detail-block"><h4>当前数据与冲突字段</h4>
          <table class="review-field-table"><thead><tr><th>字段</th><th>当前值</th></tr></thead><tbody>${fields.filter(field => !issueFields.size || issueFields.has(field.key)).map(field => `<tr class="${issueFields.has(field.key) ? 'review-focus-field' : ''}"><td>${E(field.label)}</td><td>${valueOf(field.key, field.value)}</td></tr>`).join('') || '<tr><td colspan="2">没有可直接显示的字段。</td></tr>'}</tbody></table>
        </section>
        <section class="review-detail-block"><h4>来源与相关记录</h4>${renderInfo(info)}</section>
        ${resolution ? `<section class="review-detail-block"><h4>上一次人工结论</h4><p>${E(resolution.label)} · ${E(formatTime(resolution.updated_at))}${resolution.note ? '：' + E(resolution.note) : ''}${resolution.source ? ' · ' + E(resolution.source) : ''}${resolution.stale ? '（数据已变化，需重新判断）' : ''}</p></section>` : ''}
        ${info.resolution_history?.length ? `<details class="editor-section"><summary>核查记录历史（${info.resolution_history.length}）</summary><div class="editor-section-body"><ul class="review-resolution-history">${info.resolution_history.map(entry => `<li>${E(formatTime(entry.created_at))} · ${E(entry.action)}${entry.note ? '：' + E(entry.note) : ''}${entry.source ? ' · ' + E(entry.source) : ''}</li>`).join('')}</ul></div></details>` : ''}
        ${locked ? `<section class="review-detail-block review-locked"><h4>用户指定保留</h4><p>${E(info.preserved.reason || '该记录按保留政策锁定，普通核查操作不能解除。')}</p></section>` : `<section class="review-detail-block"><h4>直接修改</h4><div id="reviewEditorMount" class="review-editor-mount"><p class="editor-help">正在准备编辑组件…</p></div><p id="reviewEditorStatus" class="review-editor-status" role="status" aria-live="polite"></p></section>
        <section class="review-detail-block review-conclusion"><h4>核查结论与依据</h4><label>结论说明<textarea id="reviewNote" rows="3" placeholder="例如：已对照赛事官网，当前数据正确；或暂缺原始出处，保留待核。">${E(resolution?.note || '')}</textarea></label><label>依据来源<input id="reviewSource" type="url" placeholder="https://…" value="${E(resolution?.source || '')}"></label>
          <div class="review-actions">
            <button class="btn" id="reviewSaveRecheck" type="button">保存并重新检查</button>
            <button class="btn" id="reviewSaveNext" type="button">保存并处理下一项</button>
            <button class="btn btn-gold" id="reviewConfirmOk" type="button">核实无误并记录</button>
            <button class="btn" id="reviewDefer" type="button">暂缓处理</button>
            ${resolution ? '<button class="btn" id="reviewReopen" type="button">重新打开</button>' : ''}
          </div></section>`}
        <div class="review-detail-footer"><button class="btn" id="reviewJump" type="button">${item.table === 'matches' ? '在表格中定位' : item.table === 'players' ? '查看人物档案' : '查看所属届次'}</button></div>`;
      const jump = document.getElementById('reviewJump');
      if (jump) jump.onclick = () => {
        const dialog = document.getElementById('reviewDialog'); dialog.close();
        if (item.table === 'matches') window.GoViewerTable?.focusMatch(item.id, item.edition_id);
        else if (item.table === 'players') window.showPlayer(item.id);
        else if (item.edition_id) window.GoViewerNavigate?.loadEdition(item.edition_id);
      };
      if (locked) return;
      const mount = document.getElementById('reviewEditorMount');
      const editorStatus = document.getElementById('reviewEditorStatus');
      let session = null;
      // 操作按钮先绑定，避免编辑组件尚未就绪时点击无响应（旧版会静默丢失一次操作）。
      const editorPending = () => {
        editorStatus.textContent = window.GoViewerEditor?.enabled()
          ? '正在准备编辑组件，请稍候再操作…'
          : '当前为浏览模式。开启编辑模式后，可在这里直接修改对应字段。';
      };
      const save = async () => {
        if (!session) return {saved: false, error: window.GoViewerEditor?.enabled() ? '编辑组件仍在准备，请稍候。' : '当前不能编辑。'};
        const result = await session.save({close: false});
        return result;
      };
      const recheck = async () => {
        const fresh = await api(`/api/review/${encodeURIComponent(item.table)}/${encodeURIComponent(item.id)}`);
        const still = (fresh.pending || []).some(reason => reason.type === item.type);
        return {still, info: fresh};
      };
      const note = () => document.getElementById('reviewNote')?.value.trim() || '';
      const source = () => document.getElementById('reviewSource')?.value.trim() || '';
      const resolve = async action => {
        const targetKey = action === 'confirmed_ok' ? neighborKey() : null;
        try {
          const result = await api('/api/review/resolve', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': token()}, body: JSON.stringify({table: item.table, id: item.id, type: item.type, action, note: note(), source: source()})});
          const message = action === 'confirmed_ok' ? '已记录核实无误；记录变化后会重新进入待核。' : action === 'deferred' ? '已记录暂缓原因，该问题继续保留待核。' : action === 'reopen' ? '已重新打开该问题。' : '已记录核查结论。';
          await loadIssues(false, 0);
          status.textContent = message;
          if (action === 'reopen' || action === 'deferred') {
            if (!selectByKey(activeKey)) showCompletedEmpty();
          } else if (action === 'confirmed_ok') {
            if (!selectByKey(targetKey)) showCompletedEmpty();
          }
          return result;
        } catch (error) { status.textContent = error.message; return null; }
      };
      const saveRecheck = async (advance) => {
        if (window.GoViewerEditor?.enabled() && !session) { editorPending(); return; }
        const saved = await save();
        if (saved.error) { editorStatus.textContent = saved.error; return; }
        if (!saved.saved && !saved.unchanged) {
          editorStatus.textContent = saved.message || '保存未完成，请检查输入后重试。';
          return;
        }
        let check;
        try {
          check = await recheck();
        } catch (error) {
          editorStatus.textContent = '重新检查失败：' + error.message + '；已保存的修改不会丢失，可再次点击。';
          return;
        }
        if (check.still) {
          editorStatus.textContent = saved.unchanged ? '数据未修改，该问题仍然存在。' : '已保存，但该问题仍然存在；请继续补充或记录暂缓原因。';
          await loadIssues(false, 0);
          if (!selectByKey(activeKey)) editorStatus.textContent += ' 当前筛选下该记录已不可见。';
          return;
        }
        // A successful re-check is recorded as a conclusion linked to this revision.
        try { await api('/api/review/resolve', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': token()}, body: JSON.stringify({table: item.table, id: item.id, type: item.type, action: 'corrected', note: note() || '保存后重新检查通过', source: source()})}); } catch (_) {}
        const message = advance ? '重新检查通过，已处理下一项。' : '重新检查通过，该问题已从待核清单移除。';
        const targetKey = neighborKey();
        await loadIssues(false, 0);
        status.textContent = message;
        if (advance) {
          if (!selectByKey(targetKey)) showCompletedEmpty();
        } else if (!selectByKey(activeKey)) {
          if (!selectByKey(targetKey)) showCompletedEmpty();
        }
      };
      const bind = (id, handler) => { const el = document.getElementById(id); if (el) el.onclick = handler; };
      bind('reviewSaveRecheck', () => saveRecheck(false));
      bind('reviewSaveNext', () => saveRecheck(true));
      bind('reviewConfirmOk', async () => {
        if (window.GoViewerEditor?.enabled() && !session) { editorPending(); return; }
        if (session?.isDirty()) { const saved = await save(); if (saved.error) { editorStatus.textContent = saved.error; return; } }
        await resolve('confirmed_ok');
      });
      bind('reviewDefer', () => resolve('deferred'));
      bind('reviewReopen', () => resolve('reopen'));
      detail.dataset.actionsReady = '1';
      if (window.GoViewerEditor?.enabled()) {
        session = await window.GoViewerEditor.embed(mount, item.table, item.id, {
          focusFields: focusLabels, statusEl: editorStatus, checkDirty: false
        });
        if (seq !== detailSeq) return;
        if (!session) editorStatus.textContent = '编辑组件读取失败；请关闭后重试。';
      } else {
        mount.innerHTML = '<p class="editor-help">当前为浏览模式。开启编辑模式后，可在这里直接修改对应字段。</p>';
      }
      detail.dataset.editorReady = '1';
    } catch (error) {
      detail.innerHTML = `<p class="editor-error">读取失败：${E(error.message)}</p>`;
    }
  }
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-review-key]');
    if (!button) return;
    const item = items.find(candidate => keyOf(candidate) === button.dataset.reviewKey) || {type: button.dataset.reviewType, table: button.dataset.reviewTable, id: button.dataset.reviewId, label: button.innerText, issue_fields: []};
    loadDetail(item);
  });
  preservedSection.addEventListener('click', event => {
    const button = event.target.closest('[data-review-preserved]');
    if (!button) return;
    loadDetail({type: 'preserved', table: button.dataset.reviewTable, id: button.dataset.reviewId, label: button.innerText, detail: '', issue_fields: []});
  });
  const btnReview = document.getElementById('btnReview');
  if (btnReview) btnReview.onclick = openIssues;
  document.getElementById('reviewRefresh').onclick = () => loadIssues(false, 0);
  document.getElementById('reviewType').onchange = () => { activeItem = null; activeKey = ''; loadIssues(false, 0); };
  document.getElementById('reviewEdition').onchange = () => { activeItem = null; activeKey = ''; loadIssues(false, 0); };
  if (list && typeof MutationObserver === 'function') {
    new MutationObserver(() => populateEditions()).observe(list, {childList: true});
  }
  if (preservedSection && typeof MutationObserver === 'function') {
    new MutationObserver(() => populateEditions()).observe(preservedSection, {childList: true});
  }
  for (const id of ['reviewClose', 'reviewFooterClose']) document.getElementById(id).onclick = () => document.getElementById('reviewDialog').close();
  for (const id of ['reviewInfoClose', 'reviewInfoFooterClose']) document.getElementById(id).onclick = () => document.getElementById('reviewInfoDialog').close();
  window.GoViewerReview = {
    infoInto,
    open,
    openIssues,
    renderInfo,
    refresh,
    buttonLabel: '来源与核查',
    commandLabel: '打开待核工作区',
    lg29BannerNotice: '本届决赛按用户指定保留：柯洁胜、无胜负、无胜负；已锁定并排除后续纠错。',
    lg29DialogNotice: '用户指定保留：柯洁胜、无胜负、无胜负。决赛已锁定，不纳入后续纠错。',
  };
})();
