/* Local database editor: unified object workspace, player profiles, history and safe saving. */
(function () {
  const M = window.GoViewerModel, E = M.escape;
  let enabled = false, metadata = null, activeSession = null, saving = false, wantNextFlag = false, lastEditorFocus = null;
  const dialog = document.getElementById('editorDialog'), form = document.getElementById('editorForm');
  const fieldsEl = document.getElementById('editorFields'), status = document.getElementById('editorStatus');
  const toggle = document.getElementById('btnEditMode'), save = document.getElementById('editorSave'), cancel = document.getElementById('editorCancel');
  const saveNext = document.getElementById('editorSaveNext');
  const impactDialog = document.getElementById('impactDialog'), impactBody = document.getElementById('impactBody');
  const confirmDialog = document.getElementById('confirmDialog');
  let impactResolve = null, confirmResolve = null;
  const notify = message => document.getElementById('editModeStatus').textContent = message;
  async function api(path, options = {}) {
    const headers = new Headers(options.headers); headers.set('X-Viewer-Compact', 'players-v1');
    const response = await fetch(path, {cache: 'no-store', ...options, headers}); let data;
    try { data = await response.json(); } catch (_) { throw new Error('请双击 start_viewer.bat 启动本地服务后再编辑。'); }
    if (!response.ok) { const error = new Error(data.error || '保存失败，请重试。'); error.status = response.status; error.data = data; throw error; }
    return data;
  }
  // 页面资料按届读取：请求快照时带上当前届次，避免服务端加载整库。
  function viewerDataParam(edition) {
    const id = edition || window.GoViewerNavigate?.currentEdition?.() || '';
    return id ? '?edition=' + encodeURIComponent(id) : '';
  }
  function busy(value) {
    saving = value;
    if (save) save.disabled = value;
    if (cancel) cancel.disabled = value;
    if (toggle) toggle.disabled = value;
    if (saveNext) saveNext.disabled = value;
    document.querySelectorAll('.quick-result').forEach(el => el.disabled = value || el.dataset.ready !== '1');
    document.querySelectorAll('[data-inline-save]').forEach(el => el.disabled = value);
  }
  const label = p => `${p.name_zh} · ${window.GoViewerFlags.info(p.nationality).name}`;
  function select(id, entries, value) {
    const el = document.createElement('select'); el.id = id; el.name = id.replace(/^editor_/, '');
    for (const [v, text] of entries) { const op = document.createElement('option'); op.value = v; op.textContent = text; el.append(op); }
    el.value = value ?? ''; return el;
  }
  function playerLabel(p, duplicates) {
    const country = window.GoViewerFlags.info(p.nationality).name;
    const native = p.name_native && p.name_native !== p.name_zh ? ` · ${p.name_native}` : '';
    const same = (duplicates.get(p.name_zh) || 0) > 1 ? `（${p.id}）` : '';
    return `${p.name_zh}${native} · ${country}${same}`;
  }
  function setPickerFlag(input, player) {
    const flag = player ? window.GoViewerFlags.info(player.nationality) : null;
    input.classList.toggle('has-flag', Boolean(flag?.file));
    input.style.backgroundImage = flag?.file ? `url("${flag.file}")` : '';
    input.title = flag?.title || '';
  }

  /* ---------- Searchable player picker with inline creation ---------- */
  function playerPicker(key, value, roster = [], opts = {}) {
    const rosterIds = new Set((roster || []).map(p => p.id));
    const pool = [...(roster || []), ...metadata.players.filter(p => !(roster || []).some(r => r.id === p.id))];
    const byId = new Map(metadata.players.map(p => [p.id, p]));
    const duplicates = new Map();
    for (const p of metadata.players) duplicates.set(p.name_zh, (duplicates.get(p.name_zh) || 0) + 1);
    const hiddenId = opts.id || ('editor_' + key);
    const hidden = document.createElement('input'); hidden.type = 'hidden'; hidden.id = hiddenId; hidden.name = key; hidden.value = value || '';
    const text = document.createElement('input'); text.type = 'search'; text.id = hidden.id + '_search'; text.className = 'player-picker-input' + (opts.className ? ' ' + opts.className : '');
    text.placeholder = opts.placeholder || '搜索中文、原文或别名'; text.autocomplete = 'off'; text.setAttribute('aria-label', opts.ariaLabel || '搜索棋手');
    if (opts.disabled) { hidden.disabled = true; text.disabled = true; }
    const list = document.createElement('div'); list.className = 'player-picker-list'; list.hidden = true; list.setAttribute('role', 'listbox');
    const box = document.createElement('div'); box.className = 'player-picker' + (opts.boxClassName ? ' ' + opts.boxClassName : ''); box.append(text, list);
    const labelOf = id => byId.get(id) ? playerLabel(byId.get(id), duplicates) : '';
    text.value = labelOf(value);
    setPickerFlag(text, byId.get(value));
    function choose(player) {
      if (player && !byId.has(player.id)) {
        byId.set(player.id, player);
        pool.push(player);
      }
      hidden.value = player?.id || '';
      text.value = labelOf(hidden.value);
      setPickerFlag(text, player);
      hidden.dispatchEvent(new Event('change', {bubbles: true}));
      opts.onChoose?.(player || null);
    }
    const picker = window.GoViewerUI.combobox(text, list, {
      delay: 0, openOnFocus: true, searchEmpty: true, activeClass: 'active',
      pinnedActions: [{action: 'create'}, {action: 'clear'}],
      extractQuery: input => input.value === labelOf(hidden.value) ? '' : input.value.trim(),
      fetchItems: query => (query ? pool.filter(player =>
        M.matchesPlayerQuery(player, query, metadata.playerAliases || {})) : pool).slice(0, 80),
      onInput() { setPickerFlag(text, null); },
      renderOption(player, {index}) {
        if (player.action === 'create') return '<button type="button" class="picker-option picker-create" data-picker-create>＋ 新建棋手…</button>';
        if (player.action === 'clear') return '<button type="button" class="picker-option picker-clear" data-picker-clear>待定（清空）</button>';
        const native = player.name_native && player.name_native !== player.name_zh ? '<small>' + E(player.name_native) + '</small>' : '';
        const duplicate = (duplicates.get(player.name_zh) || 0) > 1 ? ' · 同名档案 ' + E(player.id) : '';
        return '<button type="button" class="picker-option' + (player.id === hidden.value ? ' selected' : '')
          + '" data-picker-index="' + (index - 2) + '"><span class="picker-name">'
          + window.GoViewerFlags.html({nationality: player.nationality}) + E(player.name_zh) + native + '</span>'
          + '<span class="picker-meta">' + (rosterIds.has(player.id) ? '本届名单 · ' : '')
          + E(player.default_kiin || '—') + duplicate + '</span></button>';
      },
      onSelect(player) {
        if (player.action === 'create') openCreatePlayer({onCreated: choose});
        else choose(player.action === 'clear' ? null : player);
      },
    });
    hidden.pickerText = text; hidden.pickerBox = box;
    hidden.setDisabled = disabled => { hidden.disabled = disabled; text.disabled = disabled; if (disabled) picker.hide(); };
    hidden.setLabel = () => { text.value = labelOf(hidden.value); setPickerFlag(text, byId.get(hidden.value)); };
    return hidden;
  }
  function field(title, input, wide = false, note = '') {
    const wrap = document.createElement('div'); wrap.className = 'editor-field' + (wide ? ' editor-wide' : '');
    const l = document.createElement('label'); l.htmlFor = input.pickerText ? input.pickerText.id : input.id; l.textContent = title; wrap.append(l, input); if (input.pickerBox) wrap.append(input.pickerBox);
    if (note) { const p = document.createElement('p'); p.className = 'editor-field-note'; p.textContent = note; wrap.append(p); }
    return wrap;
  }

  /* ---------- Confirmation and impact preview dialogs ---------- */
  function settleImpact(value) {
    if (!impactResolve) return; const resolve = impactResolve; impactResolve = null;
    if (impactDialog.open) impactDialog.close(); resolve(value);
  }
  function showImpact(impact) {
    if (impactResolve) settleImpact(false);
    const items = impact.items || [];
    impactBody.innerHTML = `<p class="impact-summary">${E(impact.summary || '本次修改会联动更新其他资料。')}</p>
      <p class="editor-help">保存后以下变更会与本次修改一起生效；取消则不会写入任何内容。</p>
      <ul class="impact-list">${items.map(item => {
        if (item.kind === 'edition') {
          return `<li><strong>届次总成绩</strong><div>${item.changes.map(c => `${E(c.field)}：${E(c.before || '未载')} → ${E(c.after || '未载')}`).join('<br>')}</div></li>`;
        }
        const replace = (item.replaced || []).map(r => `替换棋手：${E(r.before)} → ${E(r.after)}`).join('<br>');
        return `<li><strong>${E(item.round_name)} · ${E(item.code)}</strong>
          <div>对局：${E(item.before_pair.join(' / '))} → ${E(item.after_pair.join(' / '))}</div>
          ${replace ? `<div class="impact-replaced">${replace}</div>` : ''}
          ${item.result_cleared ? `<div class="impact-cleared">将清空赛果：${E(item.previous_result || '未录赛果')}</div>` : ''}
        </li>`;
      }).join('')}</ul>`;
    impactDialog.showModal(); document.getElementById('impactBack').focus();
    return new Promise(resolve => { impactResolve = resolve; });
  }
  function settleConfirm(value) {
    if (!confirmResolve) return; const resolve = confirmResolve; confirmResolve = null;
    if (confirmDialog.open) confirmDialog.close(); resolve(value);
  }
  function askConfirm({title, message, confirmLabel = '确定', cancelLabel = '取消', danger = false}) {
    if (confirmResolve) settleConfirm(false);
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    const ok = document.getElementById('confirmOk'), no = document.getElementById('confirmCancel');
    ok.textContent = confirmLabel; no.textContent = cancelLabel;
    ok.classList.toggle('btn-danger', danger); ok.classList.toggle('btn-gold', !danger);
    confirmDialog.showModal(); no.focus();
    return new Promise(resolve => { confirmResolve = resolve; });
  }
  document.getElementById('impactConfirm').onclick = () => settleImpact(true);
  document.getElementById('impactBack').onclick = () => settleImpact(false);
  document.getElementById('impactClose').onclick = () => settleImpact(false);
  impactDialog.addEventListener('cancel', event => { event.preventDefault(); settleImpact(false); });
  document.getElementById('confirmOk').onclick = () => settleConfirm(true);
  document.getElementById('confirmCancel').onclick = () => settleConfirm(false);
  document.getElementById('confirmClose').onclick = () => settleConfirm(false);
  confirmDialog.addEventListener('cancel', event => { event.preventDefault(); settleConfirm(false); });

  /* ---------- Dirty state and closing ---------- */
  const MATCH_FIELDS = new Set(['match_status', 'black_player_id', 'white_player_id', 'participant_1_id', 'participant_2_id', 'winner_id', 'result_type', 'result_detail']);
  const MATCH_DERIVED_FIELDS = ['result_method', 'result_margin', 'result_unit', 'result_format_status'];
  function sessionDirty(session) {
    if (!session) return false;
    if (session.matchDraft?.dirty?.()) return true;
    for (const [key, input] of session.inputs || []) {
      if (session.table === 'matches' && MATCH_FIELDS.has(key)) continue;
      if (input.disabled) continue;
      if (input.value !== input.initialValue) return true;
    }
    return false;
  }
  function isDirty() { return sessionDirty(activeSession); }
  window.addEventListener('beforeunload', event => { if (dialog.open && isDirty()) { event.preventDefault(); event.returnValue = ''; } });
  async function requestClose() {
    if (!dialog.open || saving) return;
    if (isDirty()) {
      const discard = await askConfirm({title: '放弃未保存的修改？', message: '本页有尚未保存的修改，关闭后这些内容会丢失。', confirmLabel: '放弃修改', cancelLabel: '继续编辑', danger: true});
      if (!discard) return;
    }
    activeSession = null; dialog.close();
  }

  /* ---------- Editor service ---------- */
  if (toggle) {
    toggle.addEventListener('click', async () => {
      if (saving) return; toggle.disabled = true;
      const wasEnabled = enabled;
      try {
        if (!enabled) {
          toggle.textContent = '正在开启…'; toggle.setAttribute('aria-busy', 'true');
          notify('正在加载编辑资料，请稍候…');
          if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(location.hostname)) throw new Error('保存数据库需要本地服务。请双击 start_viewer.bat 打开查看器。');
          const edition = window.GoViewerNavigate?.currentEdition();
          const [nextMetadata, snapshot] = await Promise.all([
            api('/api/editor?lightweight=1'),
            api('/api/viewer-data' + viewerDataParam(edition))
          ]);
          if (nextMetadata.editor_version < 7) throw new Error('编辑器服务已升级，请关闭旧控制台，再双击 start_viewer.bat 重启。');
          metadata = nextMetadata;
          window.refreshViewerData(snapshot);
        }
        enabled = !enabled; document.body.classList.toggle('edit-mode', enabled); toggle.setAttribute('aria-pressed', String(enabled));
        window.dispatchEvent(new CustomEvent('go:edit-mode-changed', { detail: { enabled } }));
        toggle.innerHTML = '<span class="edit-switch__dot" aria-hidden="true"></span>' + (enabled ? '结束编辑' : '开启编辑模式');
        if (!enabled && dialog.open) dialog.close();
        notify(enabled ? '编辑模式已开启：点击棋手姓名、赛事名、届次、赛段标题或对局即可编辑。' : '编辑模式已关闭。');
        if (enabled) void loadSyncStatus();
      } catch (error) {
        enabled = wasEnabled;
        notify('开启编辑模式失败：' + error.message);
      } finally {
        toggle.innerHTML = '<span class="edit-switch__dot" aria-hidden="true"></span>' + (enabled ? '结束编辑' : '开启编辑模式');
        toggle.removeAttribute('aria-busy'); toggle.disabled = false;
      }
    });
  }

  /* ---------- Save and sync status ---------- */
  let syncState = null;
  function formatTime(iso) {
    if (!iso) return '未记录'; const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN', {hour12: false});
  }
  function renderSyncStatus(sync) {
    if (sync) syncState = sync;
    const el = document.getElementById('editorSyncStatus'); if (!el) return;
    if (!syncState) { el.innerHTML = ''; return; }
    const database = syncState.database || {}, page = syncState.page || {}, excel = syncState.excel || {};
    el.innerHTML = [
      `<span class="sync-item ${database.ok ? 'sync-ok' : 'sync-bad'}">数据库：${database.ok ? '已保存' : '保存失败'}${database.last_saved ? ' · ' + E(formatTime(database.last_saved)) : ''}${database.error ? ' · ' + E(database.error) : ''}</span>`,
      `<span class="sync-item ${page.ok ? 'sync-ok' : 'sync-warn'}">页面：${page.ok ? '已同步' : '待同步'}</span>`,
      `<span class="sync-item ${excel.ok ? 'sync-ok' : 'sync-warn'}">Excel：${excel.ok ? '已同步' : '未自动同步'}</span>`,
      page.ok ? '' : '<button class="btn sync-action" type="button" data-sync-action="page">重新同步页面</button>',
      '<button class="btn sync-action" type="button" data-sync-action="excel">Excel 同步说明</button>',
      database.ok || !activeSession?.record ? '' : '<button class="btn sync-action" type="button" data-sync-action="retry">重试保存</button>'
    ].join('');
  }
  async function loadSyncStatus() { try { renderSyncStatus(await api('/api/status')); } catch (_) {} }
  function markSaveFailed(message) {
    syncState = syncState || {}; syncState.database = {...(syncState.database || {}), ok: false, error: message}; renderSyncStatus();
  }
  function markPageSyncFailed() {
    syncState = syncState || {};
    syncState.database = syncState.database || {ok: true};
    syncState.page = {ok: false, error: '页面同步失败'};
    renderSyncStatus();
    renderEmbeddedSyncNotice();
  }
  // 对局详情保持打开时，顶栏同步状态在弹窗后面不可点；在同一弹窗内提供同样的重试入口。
  function renderEmbeddedSyncNotice() {
    const dialog = document.getElementById('matchDialog');
    if (!dialog?.open) return;
    const body = document.getElementById('matchDialogBody');
    if (!body || body.hidden) return;
    body.querySelector('[data-embedded-sync-notice]')?.remove();
    const note = document.createElement('div');
    note.className = 'game-note dialog-sync-note';
    note.dataset.embeddedSyncNotice = '1';
    const label = document.createElement('span');
    label.textContent = '已保存到数据库 · 页面同步失败。';
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn'; button.dataset.embeddedSyncRetry = '1';
    button.textContent = '重新同步页面';
    button.onclick = () => retryPageSync(button);
    note.append(label, ' ', button);
    body.prepend(note);
  }
  async function retryPageSync(button) {
    if (!enabled) return;
    if (button) button.disabled = true;
    try {
      const response = await api('/api/sync', {method: 'POST', headers: {'X-Editor-Token': metadata?.token || ''}});
      // 只刷新当前届次分片；服务端不再返回整库快照。
      window.refreshViewerData(await api('/api/viewer-data' + viewerDataParam()));
      renderSyncStatus(response.sync);
      notify('页面资料已重新同步。');
    } catch (error) {
      notify('同步失败：' + error.message);
      if (button) button.disabled = false;
    }
  }
  function openExcelHelp() {
    const excel = syncState?.excel || {};
    document.getElementById('excelStatusText').innerHTML = `<p>Excel 状态：${excel.ok ? '已同步' : '未自动同步'}${excel.modified_at ? ' · 文件时间 ' + E(formatTime(excel.modified_at)) : ''}</p>
      <p>${E(excel.note || 'Excel 不随页面编辑自动更新。')}</p>
      <p>需要更新世界大赛资料时，关闭浏览器中的编辑并运行：</p><pre class="sync-command">python -B scripts/populate_excel.py</pre>
      <p>运行前请确认正式 Excel 已关闭；该命令只处理世界大赛，不包含其他国际比赛。</p>`;
    document.getElementById('excelDialog').showModal();
  }
  document.getElementById('editorSyncStatus').addEventListener('click', async event => {
    const action = event.target.closest('[data-sync-action]')?.dataset.syncAction; if (!action) return;
    if (action === 'excel') { openExcelHelp(); return; }
    if (action === 'retry') { form.requestSubmit(); return; }
    retryPageSync(event.target.closest('button'));
  });

  /* ---------- Edit history ---------- */
  const historyDialog = document.getElementById('historyDialog'), historyList = document.getElementById('historyList');
  const historyDetail = document.getElementById('historyDetail'), historyStatus = document.getElementById('historyStatus');
  function collectKnownEditions() {
    const map = new Map();
    const put = item => {
      if (item && item.id && !map.has(item.id)) map.set(item.id, item);
    };
    for (const item of (window.TOURNAMENTS_INDEX || [])) put(item);
    const currentId = window.GoViewerNavigate?.currentEdition?.();
    const allData = window.ALL_TOURNAMENTS_DATA || {};
    for (const [id, data] of Object.entries(allData)) {
      if (!data || map.has(id)) continue;
      put(window.GoStatsBoot?.indexItemFromEdition ? window.GoStatsBoot.indexItemFromEdition(data) : {
        id: data.id || id,
        tournament_id: data.tournament_id || '',
        tournament_short: data.tournament_short || data.tournament_name || '',
        tournament_name: data.tournament_name || data.tournament_short || '',
        edition_number: data.edition_number ?? null,
        sponsor_title: data.sponsor_title ?? null,
        year: data.year ?? null,
        seq: data.seq ?? 0,
      });
    }
    const currentTid = (currentId && (map.get(currentId)?.tournament_id || allData[currentId]?.tournament_id)) || '';
    if (currentTid) {
      const cached = window.GoStatsDataClient?.getCachedTournamentEditions?.(currentTid);
      if (Array.isArray(cached)) cached.forEach(put);
    }
    return {map, currentTid, list: [...map.values()]};
  }

  function populateHistoryEditions(preserve = true) {
    const selectEl = document.getElementById('historyEdition');
    if (!selectEl) return '';
    const previous = preserve ? selectEl.value : '';
    const {map, currentTid, list} = collectKnownEditions();
    list.sort((a, b) => (a.year || 0) - (b.year || 0) || (a.seq || 0) - (b.seq || 0));
    selectEl.innerHTML = '<option value="">全部届次</option>' + list.map(e => `<option value="${E(e.id)}">${E(M.editionListTitle(e))}${e.edition_number != null ? `（${e.year}）` : ''}</option>`).join('');
    if (preserve && previous && map.has(previous)) selectEl.value = previous;
    return currentTid;
  }
  async function populateHistoryMatches() {
    const edition = document.getElementById('historyEdition').value;
    const selectEl = document.getElementById('historyMatch');
    const dataClient = window.GoStatsDataClient;
    const data = edition && (
      window.ALL_TOURNAMENTS_DATA?.[edition]
      || (dataClient ? await dataClient.ensureEdition(edition).catch(() => null) : null));
    if (!data) { selectEl.innerHTML = '<option value="">全部对局</option>'; selectEl.disabled = true; return; }
    selectEl.disabled = false;
    const options = ['<option value="">全部对局</option>'];
    for (const round of data.rounds) for (const m of round.matches) {
      const [a, b] = M.participants(m);
      options.push(`<option value="${E(m.id)}">${E(round.round_name)} · ${E(m.bracket_code || ('第' + m.match_number + '局'))} · ${E(a.name_zh || '待定')} / ${E(b.name_zh || '待定')}</option>`);
    }
    selectEl.innerHTML = options.join('');
  }
  async function openHistory() {
    if (!enabled) return;
    const currentTid = populateHistoryEditions(false);
    document.getElementById('historyEdition').value = '';
    const dataClient = window.GoStatsDataClient;
    if (currentTid && dataClient && typeof dataClient.tournamentEditions === 'function' && !dataClient.getCachedTournamentEditions?.(currentTid)) {
      dataClient.tournamentEditions(currentTid).then(res => {
        if (Array.isArray(res?.items) && res.items.length) window.GoStatsBoot?.mergeIndex?.(res.items);
        if (historyDialog.open) populateHistoryEditions(true);
      }).catch(() => {});
    }
    await populateHistoryMatches();
    historyDetail.innerHTML = '<p class="editor-help">选择左侧的修改，查看修改前后差异与联动记录。</p>';
    historyStatus.textContent = '';
    if (!historyDialog.open) historyDialog.showModal();
    document.getElementById('historyEdition').focus();
    await loadHistory(0);
  }
  async function loadHistory(offset = 0) {
    const params = new URLSearchParams({limit: '30', offset: String(offset)});
    const edition = document.getElementById('historyEdition').value;
    const match = document.getElementById('historyMatch').value;
    const from = document.getElementById('historyFrom').value;
    const to = document.getElementById('historyTo').value;
    if (edition) params.set('edition', edition);
    if (match) params.set('match', match);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    historyStatus.textContent = '正在读取修改记录…';
    try {
      const data = await api('/api/history?' + params.toString());
      const kindText = kind => ({undo:'撤销',create:'新增',batch_edit:'批量修改',batch:'批量修改',sgf_import:'导入棋谱',sgf_replace:'替换棋谱',sgf_version:'保存棋谱新版本',sgf_unlink:'解除棋谱关联'})[kind] || '修改';
      const rows = data.batches.map(batch => `<article class="history-item ${batch.kind === 'undo' ? 'history-undo' : batch.kind === 'create' ? 'history-create' : batch.kind?.startsWith('sgf_') ? 'history-sgf' : ''}">
        <div class="history-item-head"><strong>${E(kindText(batch.kind))}</strong><span>${E(formatTime(batch.saved_at))}</span></div>
        <div class="history-item-source">${E(batch.source_label)}</div>
        <div class="history-item-meta">${batch.entries} 条记录${batch.entries > 1 ? ' · 联动 ' + (batch.entries - 1) + ' 条' : ''}</div>
        <div class="history-item-fields">${E((batch.fields || []).join('、'))}</div>
        <div class="history-item-actions">
          <button class="btn" type="button" data-history-detail="${E(batch.batch_id)}">查看差异</button>
          <button class="btn" type="button" data-history-undo="${E(batch.batch_id)}">撤销</button>
        </div></article>`).join('');
      historyList.innerHTML = `<p class="editor-help">共 ${data.total} 次修改${data.total > data.batches.length + offset ? '，已显示 ' + (offset + data.batches.length) + ' 次' : ''}</p>`
        + (rows || '<p class="history-empty">没有符合筛选条件的修改。</p>')
        + (data.total > offset + data.batches.length ? '<button class="btn" id="historyMore" type="button">加载更多</button>' : '');
      const more = document.getElementById('historyMore'); if (more) more.onclick = () => loadHistory(offset + data.batches.length);
      historyStatus.textContent = '';
    } catch (error) { historyStatus.textContent = error.message; }
  }
  async function showBatchDetail(batchId) {
    try {
      const detail = await api('/api/history/' + encodeURIComponent(batchId));
      const detailKind = ({undo:'撤销记录',create:'新增记录',sgf_import:'棋谱导入',sgf_replace:'棋谱替换',sgf_version:'棋谱新版本',sgf_unlink:'棋谱解除关联'})[detail.kind] || '修改记录';
      historyDetail.innerHTML = `<div class="history-detail-head"><div><strong>${E(detail.source_label)}</strong> · ${detailKind}</div><div>${E(formatTime(detail.saved_at))}</div></div>`
        + detail.entries.map(entry => `<section class="history-entry ${entry.relation === 'cascade' ? 'history-cascade' : ''}">
            <h4>${E(entry.record_label)} <span class="history-badge">${entry.relation === 'source' ? '本记录' : '联动'}</span>${entry.created ? '<span class="history-badge history-created">新建</span>' : ''}${entry.deleted ? '<span class="history-badge history-deleted">删除</span>' : ''}${entry.protected ? '<span class="history-badge history-protected">用户指定保留</span>' : ''}</h4>
            <table><thead><tr><th>字段</th><th>修改前</th><th>修改后</th></tr></thead><tbody>${entry.fields.map(f => `<tr><td>${E(f.label)}</td><td>${E(f.before)}</td><td>${E(f.after)}</td></tr>`).join('')}</tbody></table>
          </section>`).join('')
        + (detail.backup_path ? `<p class="editor-help">备份文件：${E(detail.backup_path)} · ${detail.backup_available ? '快照可用' : '快照已轮转或不可用'}</p>` : '');
    } catch (error) { historyStatus.textContent = error.message; }
  }
  async function undoBatch(batchId) {
    const confirmed = await askConfirm({title: '撤销这次修改？', message: '将整体恢复本批次的本记录与联动记录。若之后有更新的修改或外部引用，会列出冲突并保持现状。', confirmLabel: '撤销', cancelLabel: '取消', danger: true});
    if (!confirmed) return;
    historyStatus.textContent = '正在撤销…';
    try {
      const response = await api('/api/undo', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({batch_id: batchId})});
      if (response.undone === false) { historyStatus.textContent = response.message; return; }
      if (response.snapshot && !response.refresh_pending) { try { window.refreshViewerData(response.snapshot); } catch (_) { response.refresh_pending = true; } }
      if (response.sync) renderSyncStatus(response.sync);
      historyStatus.textContent = response.message + (response.refresh_pending ? ' 页面同步失败，请点状态栏“重新同步页面”。' : '');
      await loadHistory(0);
      historyDetail.innerHTML = '<p class="editor-help">撤销已记录为一条新修改，可再次查看。</p>';
      // 撤销后待核清单的数量、选中项与焦点需要同步，避免停留在已恢复前的状态。
      window.GoViewerReview?.refresh?.();
    } catch (error) {
      if (error.status === 409 && error.data?.conflicts) {
        historyStatus.innerHTML = `<strong>未撤销：${E(error.message)}</strong><ul class="history-conflicts">${error.data.conflicts.map(c => `<li><strong>${E(c.record)}</strong> · ${E(c.field)}：当前 ${E(c.actual)}，期望 ${E(c.expected)}（${E(c.reason)}）</li>`).join('')}</ul>`;
      } else historyStatus.textContent = error.message;
    }
  }
  document.getElementById('btnHistory').onclick = openHistory;
  document.getElementById('historyClose').onclick = () => historyDialog.close();
  document.getElementById('closeHistoryDialog').onclick = () => historyDialog.close();
  document.getElementById('historyEdition').onchange = () => { populateHistoryMatches(); loadHistory(0); };
  document.getElementById('historyMatch').onchange = () => loadHistory(0);
  document.getElementById('historyRefresh').onclick = () => loadHistory(0);
  historyList.addEventListener('click', event => {
    const detailButton = event.target.closest('[data-history-detail]');
    if (detailButton) { showBatchDetail(detailButton.dataset.historyDetail); return; }
    const undoButton = event.target.closest('[data-history-undo]');
    if (undoButton) undoBatch(undoButton.dataset.historyUndo);
  });
  document.getElementById('excelClose').onclick = () => document.getElementById('excelDialog').close();

  /* ---------- Match controls ---------- */
  const MATCH_METHODS = [
    ['unknown', '胜法待补'], ['resignation', '中盘胜'], ['points_目', '目数胜'],
    ['points_子', '子数胜'], ['points_点', '点数胜'], ['timeout', '对手超时胜'],
    ['forfeit', '对手弃权胜'], ['penalty', '对手犯规胜'], ['custom', '保留／填写原赛果文字']
  ];

  function ruleRegime(rules) {
    const text = String(rules || '').trim().toLowerCase();
    if (/应氏|ing|goe/.test(text)) return 'ing';
    if (/中|chinese/.test(text)) return 'chinese';
    return 'territory';
  }

  function methodsFor(rules, currentUnit) {
    const regime = ruleRegime(rules);
    const keepCurrent = methods => {
      const key = 'points_' + currentUnit;
      if (['目', '子', '点'].includes(currentUnit) && !methods.some(m => m[0] === key)) {
        methods.splice(3, 0, [key, `${currentUnit}数胜（原单位，待核）`]);
      }
      return methods;
    };
    if (regime === 'ing') {
      return keepCurrent([
        ['unknown', '胜法待补'], ['resignation', '不计点胜'], ['points_点', '点数胜'],
        ['timeout', '对手超时胜'], ['forfeit', '对手弃权胜'], ['penalty', '对手犯规胜'],
        ['custom', '保留／填写原赛果文字']
      ]);
    }
    if (regime === 'chinese') {
      return keepCurrent([
        ['unknown', '胜法待补'], ['resignation', '中盘胜'], ['points_子', '子数胜'],
        ['timeout', '对手超时胜'], ['forfeit', '对手弃权胜'], ['penalty', '对手犯规胜'],
        ['custom', '保留／填写原赛果文字']
      ]);
    }
    return keepCurrent([
      ['unknown', '胜法待补'], ['resignation', '中盘胜'], ['points_目', '目数胜'],
      ['timeout', '对手超时胜'], ['forfeit', '对手弃权胜'], ['penalty', '对手犯规胜'],
      ['custom', '保留／填写原赛果文字']
    ]);
  }

  function buildMatchResult({ winnerColor, method, margin, customDetail, row, rules }) {
    if (method === 'custom') {
      return {
        result_type: row?.result_type || '胜',
        result_detail: (customDetail || '').trim() || '胜',
        result_method: 'unknown',
        result_margin: null,
        result_unit: null
      };
    }
    const regime = ruleRegime(rules || row?.rules);
    const resignationLabel = regime === 'ing' ? '不计点胜' : '中盘胜';
    const kinds = {unknown: '胜', resignation: resignationLabel, timeout: '对手超时胜', forfeit: '对手弃权胜', penalty: '对手犯规胜'};
    let result = kinds[method];
    let result_type = result;
    let result_method = method;
    let result_margin = null;
    let result_unit = null;
    if (method && method.startsWith('points_')) {
      const unit = method.slice(-1);
      const val = Number(margin);
      if (!Number.isFinite(val) || val <= 0) throw new Error('请选择或输入正数胜差。');
      result = String(val) + unit + '胜';
      result_type = unit + '数胜';
      result_method = 'points';
      result_margin = String(val);
      result_unit = unit;
    }
    const colorPrefix = winnerColor === 'black' ? '黑' : winnerColor === 'white' ? '白' : '';
    const ruled = {timeout: '超时', forfeit: '弃权', penalty: '犯规'};
    if (method === 'forfeit' && /不战/.test(row?.result_detail || row?.result_type || '')) {
      result_type = '不战胜';
      result = '不战胜';
    }
    const result_detail = colorPrefix && ruled[method] && method !== 'penalty'
      ? (result_type === '不战胜' ? colorPrefix + '棋不战获胜' : colorPrefix + '棋因对手' + ruled[method] + '获胜')
      : colorPrefix + (result || '胜');
    return { result_type, result_detail, result_method, result_margin, result_unit };
  }

  function matchControls(row, data) {
    const roster = data.roster || [];
    const a = playerPicker('player_a', row.black_player_id || row.participant_1_id, roster);
    const b = playerPicker('player_b', row.white_player_id || row.participant_2_id, roster);
    const colors = select('editor_colors', [['unknown', '黑白未知'], ['a_black', '棋手一执黑、棋手二执白'], ['a_white', '棋手一执白、棋手二执黑']], row.black_player_id ? 'a_black' : 'unknown');
    const statuses = (metadata.statuses || []).map(s => [s.value, s.label]);
    const gameStatus = select('editor_match_status', statuses, row.match_status || M.matchStatus(row));
    const winner = select('editor_winner_id', [['', '胜者待定']], row.winner_id);
    const rules = data.rules || row.rules;
    const methods = methodsFor(rules, row.result_method === 'points' ? row.result_unit : null);
    const defaultPointsUnit = ruleRegime(rules) === 'ing' ? '点' : ruleRegime(rules) === 'chinese' ? '子' : '目';
    const initialMethod = row.result_method === 'points' ? 'points_' + (row.result_unit || defaultPointsUnit) : methods.some(x => x[0] === row.result_method) ? row.result_method : 'custom';
    const method = select('editor_result_method', methods, initialMethod);
    const defaultMarginVal = defaultPointsUnit === '子' ? '0.75' : defaultPointsUnit === '点' ? '1' : '0.5';
    const margin = select('editor_result_margin', [[defaultMarginVal, defaultMarginVal], ['other', '其他胜差']], row.result_margin || defaultMarginVal);
    const amount = document.createElement('input'); amount.type = 'number'; amount.step = 'any'; amount.min = '0'; amount.id = 'editor_custom_margin'; amount.value = row.result_margin || '';
    const raw = document.createElement('textarea'); raw.id = 'editor_result_detail'; raw.rows = 2; raw.value = row.result_detail || '';
    const basic = document.createElement('div'); basic.className = 'editor-wide editor-match-grid';
    const hint = document.createElement('p'); hint.className = 'editor-wide editor-help';
    hint.textContent = `本届名单${roster.length}人${data.roster_complete ? ' · 名单齐全' : ''}。${data.draw_policy === 'fixed' ? '固定签位：保存胜者后自动推进，清除失效的下游赛果。' : '未启用固定签位联动：仅保存本局。'}`;
    const statusHint = document.createElement('p'); statusHint.className = 'editor-wide editor-help editor-status-hint';
    basic.append(hint, field('比赛状态', gameStatus), field('棋手一', a), field('棋手二', b), field('黑白', colors), field('本局胜者', winner), field('具体胜法', method), field('胜差（按原单位）', margin), field('其他胜差', amount), field('原赛果文字', raw, true), statusHint);
    const updateWinner = () => {
      const old = winner.value; winner.replaceChildren(new Option('胜者待定', ''));
      for (const id of [a.value, b.value].filter(Boolean)) { const p = metadata.players.find(p => p.id === id); winner.add(new Option(p?.name_zh || id, id)); }
      winner.value = [a.value, b.value].includes(old) ? old : '';
    };
    const updateMargins = () => {
      const old = margin.value;
      const isIng = method.value === 'points_点';
      const isChinese = method.value === 'points_子';
      margin.replaceChildren();
      if (isChinese) {
        for (let i = 0.75; i <= 30.75; i += 1) margin.add(new Option(String(i), String(i)));
        for (let i = 0.25; i <= 30.25; i += 0.5) {
          if (![...margin.options].some(o => o.value === String(i))) margin.add(new Option(String(i), String(i)));
        }
      } else if (isIng) {
        for (let i = 1; i <= 30; i += 1) margin.add(new Option(String(i), String(i)));
      } else {
        for (let i = 0.5; i <= 30; i += 0.5) margin.add(new Option(String(i), String(i)));
      }
      margin.add(new Option('其他胜差', 'other'));
      margin.value = [...margin.options].some(o => o.value === old) ? old : 'other';
      if (!amount.value) amount.value = row.result_margin || '';
    };
    const visibility = () => {
      const decided = gameStatus.value === 'decided', points = method.value.startsWith('points_');
      winner.disabled = !decided;
      margin.parentElement.hidden = !decided || !points; amount.parentElement.hidden = !decided || !points || margin.value !== 'other';
      raw.parentElement.hidden = !decided || method.value !== 'custom';
      method.disabled = !decided || !winner.value;
      margin.disabled = !decided || !points; amount.disabled = !decided || !points || margin.value !== 'other';
      raw.disabled = !decided || method.value !== 'custom';
      statusHint.textContent = gameStatus.value === 'no_result' ? '无胜负：不记录胜者；与待赛、赛果待补分开保存。' : gameStatus.value === 'scheduled' ? '待赛：清除胜者与赛果，保留已知对阵。' : gameStatus.value === 'pending' ? '赛果待补：对局已发生但赛果未录；不计为“无胜负”。' : '有胜负：须选择本局胜者。';
    };
    updateWinner(); winner.value = row.winner_id || ''; updateMargins();
    if (row.result_margin) margin.value = [...margin.options].some(o => o.value === String(row.result_margin)) ? String(row.result_margin) : 'other';
    visibility();
    const signature = () => JSON.stringify([a.value, b.value, colors.value, gameStatus.value, winner.value, method.value, margin.value, amount.value, raw.value]);
    const initial = signature();
    for (const el of [a, b]) el.onchange = () => { updateWinner(); winner.value = ''; if (gameStatus.value === 'decided') gameStatus.value = 'pending'; visibility(); };
    gameStatus.onchange = () => { if (gameStatus.value !== 'decided') winner.value = ''; visibility(); };
    winner.onchange = () => { if (winner.value) gameStatus.value = 'decided'; else if (gameStatus.value === 'decided') gameStatus.value = 'pending'; visibility(); };
    method.onchange = () => { updateMargins(); visibility(); }; margin.onchange = visibility;
    return {
      element: basic,
      dirty: () => signature() !== initial,
      draft: () => {
        if (signature() === initial) return {};
        if (a.value && a.value === b.value) throw new Error('对局双方须是不同棋手。');
        const draft = {match_status: gameStatus.value, black_player_id: null, white_player_id: null, participant_1_id: null, participant_2_id: null, winner_id: null};
        if (colors.value === 'unknown') { draft.participant_1_id = a.value || null; draft.participant_2_id = b.value || null; }
        else {
          if (!a.value || !b.value) throw new Error('指定黑白前请先选择双方棋手。');
          draft.black_player_id = colors.value === 'a_black' ? a.value : b.value; draft.white_player_id = colors.value === 'a_black' ? b.value : a.value;
        }
        if (gameStatus.value === 'decided') {
          if (!winner.value) throw new Error('“有胜负”须选择本局胜者；若尚未比赛请改选“待赛”。');
          draft.winner_id = winner.value;
          const winnerColor = winner.value === draft.black_player_id ? 'black' : winner.value === draft.white_player_id ? 'white' : 'unknown';
          const val = margin.value === 'other' ? amount.value : margin.value;
          const res = buildMatchResult({ winnerColor, method: method.value, margin: val, customDetail: raw.value, row, rules });
          draft.result_type = res.result_type;
          draft.result_detail = res.result_detail;
          draft.result_method = res.result_method;
          draft.result_margin = res.result_margin;
          draft.result_unit = res.result_unit;
        } else {
          if (gameStatus.value === 'no_result') { draft.result_type = '无胜负'; draft.result_detail = '无胜负'; }
          else { draft.result_type = null; draft.result_detail = null; draft.moves_count = null; draft.series_winner_id = null; draft.series_score = null; }
        }
        for (const side of ['black', 'white']) if (draft[side + '_player_id'] !== row[side + '_player_id']) {
          const oldSide = row.black_player_id === draft[side + '_player_id'] ? 'black' : row.white_player_id === draft[side + '_player_id'] ? 'white' : null;
          draft[side + '_rank'] = oldSide ? row[oldSide + '_rank'] : null; draft[side + '_association'] = oldSide ? row[oldSide + '_association'] : null;
        }
        return Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== row[k]));
      }
    };
  }

  /* ---------- Field rendering ---------- */
  const COMMON_FIELDS = {
    players: new Set(['name_zh', 'name_native', 'name_native_language', 'name_aliases', 'nationality', 'default_kiin', 'default_rank', 'birth_date', 'birth_date_precision']),
    matches: new Set(['date', 'notes', 'result_note']),
    editions: new Set(['edition_number', 'year', 'start_date', 'end_date', 'finals_type', 'finals_score', 'notes']),
    rounds: new Set(['round_name', 'date_range', 'location', 'schedule_note']),
    tournaments: new Set(['name_zh', 'short_name', 'category', 'status', 'start_year', 'end_year', 'notes'])
  };
  const VERIFY_FIELDS = new Set(['name_native_status', 'name_native_source', 'name_native_note', 'name_romanized', 'verification_status', 'verification_date', 'verification_source', 'profile_note']);
  function parseAliasValue(value) {
    if (!value) return '';
    if (Array.isArray(value)) return value.join('\n');
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.join('\n') : String(value); } catch (_) { return String(value); }
  }
  function inputFor(spec, row, references) {
    const value = row[spec.key]; let input;
    if (spec.type === 'player') input = playerPicker(spec.key, value);
    else if (spec.type === 'match') input = select('editor_' + spec.key, [['', '无'], ...references.map(p => [p.id, `${p.round_name} · ${p.bracket_code || p.match_number} · ${p.player_a || '待定'} / ${p.player_b || '待定'}`])], value);
    else if (spec.key === 'draw_policy') input = select('editor_' + spec.key, [['unknown', '尚未核实'], ['fixed', '固定签位，不重新抽签'], ['redraw', '后续重新抽签']], value);
    else if (spec.key === 'category') input = select('editor_' + spec.key, [['world', '世界大赛'], ['women_world', '女子世界大赛'], ['international', '其他国际比赛'], ['domestic', '国内比赛'], ['archive_only', '仅赛事档案']], value);
    else if (spec.key === 'next_slot') input = select('editor_' + spec.key, [['', '无'], ['participant_1', '棋手一'], ['participant_2', '棋手二'], ['black', '执黑位置'], ['white', '执白位置']], value);
    else if (spec.key === 'nationality') {
      const options = [['', '未载'], ...Object.entries(window.GoViewerFlags.countries), ['EUR', '欧洲'], ['UNK', '未载']];
      // 未纳入显示映射的代码按原值保留，避免编辑时被误显示为“未载”。
      if (value && !options.some(([code]) => code === value)) options.push([value, value]);
      input = select('editor_' + spec.key, options, value);
    }
    else if (spec.key === 'has_third_place_match') input = select('editor_' + spec.key, [['', '未载'], ['1', '是'], ['0', '否']], value);
    else if (spec.key === 'status') input = select('editor_' + spec.key, [['active', '现行赛事'], ['defunct', '历史已终结']], value);
    else if (spec.type === 'precision') input = select('editor_' + spec.key, [['', '未记录'], ['day', '日'], ['month', '月'], ['year', '年'], ['unknown', '未知']], value);
    else if (spec.type === 'verification') input = select('editor_' + spec.key, [['', '未记录'], ['已核实', '已核实'], ['部分核实', '部分核实'], ['待核', '待核'], ['不适用', '不适用'], ['未记录', '未记录']], value);
    else if (spec.type === 'aliases') { input = document.createElement('textarea'); input.rows = 3; input.value = parseAliasValue(value); input.placeholder = '每行一个别名；也支持逗号分隔'; }
    else if (spec.type === 'birthdate') { input = document.createElement('input'); input.type = 'text'; input.value = value ?? ''; input.placeholder = 'YYYY、YYYY-MM 或 YYYY-MM-DD'; }
    else if (spec.type === 'matchdate') { input = document.createElement('input'); input.type = 'text'; input.value = value ?? ''; input.placeholder = 'YYYY、YYYY-MM 或 YYYY-MM-DD'; input.title = '按来源保留年、月或日精度；未知日期留空，不补造月日。'; }
    else {
      input = document.createElement(/notes?$/.test(spec.key) || ['time_limit', 'host_associations', 'sponsor_history', 'profile_note', 'name_native_note'].includes(spec.key) ? 'textarea' : 'input');
      if (input.tagName === 'INPUT') { input.type = spec.type === 'integer' ? 'number' : spec.type === 'date' ? 'date' : 'text'; if (spec.type === 'integer') { input.step = '1'; input.min = spec.key === 'draw_order' ? '1' : '0'; } }
      else input.rows = 3;
      input.value = value ?? '';
    }
    input.id = 'editor_' + spec.key; input.name = spec.key; input.required = spec.required; input.initialValue = input.value;
    input.readValue = () => {
      const typed = input.value.trim();
      if (!typed) return spec.type === 'aliases' ? null : null;
      if (spec.type === 'aliases') return typed.split(/[\n,，、;；]+/).map(s => s.trim()).filter(Boolean);
      if (spec.type === 'integer') { const n = Number(typed); if (!Number.isInteger(n)) throw new Error(spec.label + '须为整数。'); return n; }
      return typed;
    };
    return input;
  }
  function protectionBanner(data) {
    if (!data.protection?.locked) return null;
    const p = document.createElement('div'); p.className = 'editor-protection';
    const lockedFields = data.fields.filter(f => f.protected).map(f => f.label);
    p.innerHTML = `<strong>用户指定保留</strong><div>${E(data.protection.reason || '该记录已按保留政策锁定。')}</div>
      <div>${data.protection.all_fields ? '本记录字段只读，不能在此修改。' : '以下字段只读：' + E(lockedFields.join('、'))}${data.protection.all_fields ? '' : '；其余字段仍可编辑。'}</div>`;
    return p;
  }
  function section(title, open = false) {
    const details = document.createElement('details'); details.className = 'editor-section'; details.open = open;
    const summary = document.createElement('summary'); summary.textContent = title; details.append(summary);
    const body = document.createElement('div'); body.className = 'editor-section-body'; details.append(body);
    return {details, body};
  }
  function renderFields(mount, data, options = {}) {
    mount.replaceChildren();
    const banner = protectionBanner(data); if (banner) mount.append(banner);
    const context = document.createElement('div'); context.className = 'editor-context';
    context.innerHTML = `<strong>${E(data.label || data.title)}</strong><span>${E(data.title)}</span>`;
    mount.append(context);
    let matchDraft = null;
    const focus = new Set(options.focusFields || []);
    let main = mount;
    let pending = null;
    if (focus.size) { pending = section('待核字段', true); mount.append(pending.details); }
    const verify = section('核查与来源', options.openVerify || false);
    const advanced = section('其他资料与高级设置', options.openAdvanced || false);
    if (data.table === 'matches' && !data.protection?.all_fields) {
      matchDraft = matchControls(data.record, data);
      mount.append(matchDraft.element);
    }
    for (const spec of data.fields) {
      if (data.table === 'matches' && MATCH_FIELDS.has(spec.key)) continue;
      const input = inputFor(spec, data.record, data.matches || []);
      if (spec.protected) { input.setDisabled?.(true); input.disabled = true; input.title = spec.protected_reason || '用户指定保留'; if (input.pickerText) input.pickerText.title = input.title; }
      const note = spec.protected ? spec.protected_reason : '';
      let parent = main;
      if (focus.has(spec.key)) parent = pending.body;
      else if (data.table === 'players' && VERIFY_FIELDS.has(spec.key)) parent = verify.body;
      else if (!COMMON_FIELDS[data.table]?.has(spec.key)) parent = advanced.body;
      parent.append(field(spec.label + (spec.required ? ' *' : '') + (spec.protected ? '（只读）' : ''), input, /notes?$/.test(spec.key), note));
    }
    if (verify.body.childElementCount) mount.append(verify.details);
    if (advanced.body.childElementCount) mount.append(advanced.details);
    return {matchDraft};
  }
  function collectSessionChanges(session) {
    const changes = session.matchDraft ? session.matchDraft.draft() : {};
    for (const spec of session.fields) {
      if (session.table === 'matches' && MATCH_FIELDS.has(spec.key)) continue;
      if (spec.protected) continue;
      const input = session.inputs.get(spec.key); if (!input || input.disabled) continue;
      if (input.value !== input.initialValue) changes[spec.key] = input.readValue();
    }
    // The server derives method/margin/unit from the editable result text.
    // Keep the request compatible with already-running editor services too.
    if (session.table === 'matches') {
      for (const key of MATCH_DERIVED_FIELDS) delete changes[key];
    }
    return changes;
  }
  async function persist(table, id, revision, changes, onStage) {
    onStage?.('正在写入数据库…');
    const response = await api('/api/records', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({table, id, revision, fields: changes})});
    if (response.saved && !response.refresh_pending) {
      // 只有数据库确实返回 saved 之后，才进入“同步页面”阶段；不以提交动作冒充已保存。
      onStage?.('已保存到数据库，正在同步页面…');
      try { window.refreshViewerData(response.snapshot || await api('/api/viewer-data' + viewerDataParam())); metadata.players = window.PLAYERS_DATA; metadata.playerAliases = {ids: window.PLAYER_ID_ALIASES || metadata.playerAliases?.ids || {}, names: window.PLAYER_NAME_ALIASES || metadata.playerAliases?.names || {}}; } catch (_) { response.refresh_pending = true; response.message = '已保存到数据库 · 页面同步失败，请点状态栏“重新同步页面”。'; }    }
    return response;
  }
  const IMPACT_FIELDS = new Set([
    'winner_id', 'match_status', 'black_player_id', 'white_player_id',
    'participant_1_id', 'participant_2_id', 'result_type', 'result_detail',
    'game_number'
  ]);
  async function confirmImpact(table, id, fields) {
    if (table !== 'matches') return true;
    if (fields && !Object.keys(fields).some(k => IMPACT_FIELDS.has(k))) return true;
    const impact = await api('/api/impact', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({table, id, fields})});
    if (!impact.has_impact) return true;
    return showImpact(impact);
  }
  async function makeSession(table, id, mount, options = {}) {
    const data = await api(`/api/records/${encodeURIComponent(table)}/${encodeURIComponent(id)}`);
    data.table = table;
    if (table === 'matches') data.record.match_status = data.record.match_status || M.matchStatus(data.record);
    const rendered = renderFields(mount, data, options);
    const session = {table, id, data, record: data.record, revision: data.revision, fields: data.fields,
      matchDraft: rendered.matchDraft, options, mount, inputs: new Map()};
    // Collect the inputs from the mounted subtree, including inline forms that are not #editorForm.
    for (const spec of data.fields) {
      const input = mount.querySelector(`[name="${CSS.escape(spec.key)}"]`);
      if (input) session.inputs.set(spec.key, input);
    }
    session.isDirty = () => sessionDirty(session);
    session.collect = () => collectSessionChanges(session);
    session.setStatus = message => { const el = options.statusEl || status; if (el) el.textContent = message; };
    session.save = async ({close = false, next = false, confirm = true} = {}) => {
      if (saving) return {saved: false};
      try {
        const changes = session.collect();
        if (!Object.keys(changes).length) { session.setStatus('内容没有变化。'); return {saved: false, unchanged: true}; }
        busy(true); session.setStatus('正在核对联动影响…');
        if (confirm && !(await confirmImpact(session.table, session.id, changes))) { session.setStatus('已取消保存，未写入任何内容。'); return {saved: false, cancelled: true}; }
        const response = await persist(session.table, session.id, session.revision, changes, message => session.setStatus(message));
        if (response.saved) {
          if (response.refresh_pending) {
            markPageSyncFailed();
          } else if (response.sync) {
            renderSyncStatus(response.sync);
          }
          session.revision = response.revision || session.revision;
          for (const input of session.inputs.values()) input.initialValue = input.value;
          if (response.refresh_pending) {
            session.setStatus(response.message || '已保存到数据库 · 页面同步失败，请点状态栏“重新同步页面”。');
          } else {
            session.setStatus(response.message || '已保存 · 页面已同步。');
          }
          if (options.onSaved) await options.onSaved(response, session);
          if (close) { activeSession = null; dialog.close(); }
          if (options.keepOpen === false) { /* caller handles closing */ }
        } else session.setStatus(response.message || '没有保存。');
        return response;
      } catch (error) {
        session.setStatus(error.message); markSaveFailed(error.message); return {saved: false, error: error.message};
      } finally { busy(false); }
    };
    return session;
  }

  async function open(table, id, options = {}) {
    if (!enabled || saving) return;
    lastEditorFocus = document.activeElement;
    fieldsEl.replaceChildren(); status.textContent = '正在读取数据库…'; save.disabled = true;
    document.getElementById('editorTitle').textContent = '编辑资料'; if (!dialog.open) dialog.showModal();
    try {
      activeSession = await makeSession(table, id, fieldsEl, {...options, statusEl: status});
      dialog.dataset.recordTable = table; dialog.dataset.recordId = id;
      document.getElementById('editorTitle').textContent = '编辑' + activeSession.data.title;
      if (activeSession.data.protection?.all_fields) {
        save.disabled = true; saveNext.hidden = true;
        status.textContent = '该记录按用户指定保留锁定，字段只读；可通过编辑其他轮次或资料继续维护。';
      } else {
        status.textContent = table === 'matches' ? '本局及联动签位一起备份、保存。修改前会先列出受影响的后续对局；未受影响的分支保留。' : table === 'players' ? '人物档案修改会保留历史快照；比赛中已录入的段位、协会等历史快照不会被静默改写。' : '修改后按“保存到数据库”生效。';
        save.disabled = false; saveNext.hidden = table !== 'matches';
      }
      const firstField = fieldsEl.querySelector('input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled])');
      (firstField || document.getElementById('editorCancel')).focus();
    } catch (error) { status.textContent = error.message; activeSession = null; }
  }

  async function embed(mount, table, id, options = {}) {
    if (!enabled) return null;
    const previous = mount.dataset.sessionTable;
    if (previous && options.checkDirty !== false && mount._session?.isDirty?.()) {
      const discard = await askConfirm({title: '放弃未保存的修改？', message: '当前人物或记录有未保存的修改，切换后会丢失。', confirmLabel: '放弃修改', cancelLabel: '继续编辑', danger: true});
      if (!discard) return mount._session;
    }
    mount.innerHTML = '<p class="editor-help">正在读取资料…</p>';
    try {
      const session = await makeSession(table, id, mount, {...options, statusEl: options.statusEl || null});
      mount._session = session; mount.dataset.sessionTable = table; mount.dataset.sessionId = id;
      return session;
    } catch (error) {
      mount.innerHTML = `<p class="editor-error">${E(error.message)}</p>`;
      return null;
    }
  }

  /* ---------- Player creation ---------- */
  const createDialog = document.getElementById('playerCreateDialog');
  const createForm = document.getElementById('playerCreateForm');
  const createFields = document.getElementById('playerCreateFields');
  const createStatus = document.getElementById('playerCreateStatus');
  let createContext = null;
  const playerForm = window.GoViewerPlayerForm;
  const playerCreate = window.GoViewerUI.dialog(createDialog, {
    beforeClose: () => !saving,
    onClose() { if (!createDialog.open) createContext = null; },
  });
  function buildCreateFields() {
    const specs = (metadata.schemas?.players || []).filter(spec => !['name_native_status', 'name_native_source', 'name_native_note', 'name_romanized'].includes(spec.key));
    playerForm.render(createFields, specs, {}, {idPrefix: 'editor_'});
  }
  function openCreatePlayer(context = {}) {
    if (!enabled) return;
    createContext = context;
    buildCreateFields();
    createStatus.textContent = '未知内容可以留空；创建后仍可在人物档案中补充。';
    document.getElementById('playerCreateSimilar').innerHTML = '';
    playerCreate.open();
    createFields.querySelector('input:not([type="hidden"]),select,textarea')?.focus();
  }
  async function submitCreatePlayer(confirmDuplicate = false) {
    if (!enabled || saving) return;
    const fields = playerForm.changes(createFields, {omitEmpty: true, numericIntegers: true});
    if (!fields.name_zh) { createStatus.textContent = '简体中文姓名不能为空。'; return; }
    let retryDuplicate = false;
    busy(true); createStatus.textContent = '正在检查重名并创建…';
    try {
      const response = await playerForm.create(api, metadata.token, fields, confirmDuplicate);
      if (response.snapshot) { try { window.refreshViewerData(response.snapshot); } catch (_) {} }
      metadata.players = window.PLAYERS_DATA || metadata.players;
      const record = response.record;
      if (record) {
        if (!metadata.players.some(p => p.id === record.id)) metadata.players.push(record);
        const aliases = record.name_aliases ? (() => { try { return JSON.parse(record.name_aliases); } catch (_) { return []; } })() : [];
        for (const alias of aliases) {
          const names = metadata.playerAliases?.names || {};
          names[record.id] = [...new Set([...(names[record.id] || []), alias])];
          metadata.playerAliases = {...(metadata.playerAliases || {}), names};
        }
      }
      createStatus.textContent = response.message || '已创建人物档案。';
      if (createDialog.open) createDialog.close();
      const callback = createContext?.onCreated;
      createContext = null;
      if (callback && record) callback(record);
      notify(response.message || '已创建人物档案。');
    } catch (error) {
      if (!confirmDuplicate && playerForm.showDuplicates(document.getElementById('playerCreateSimilar'), error)) {
        const proceed = await askConfirm({title: '仍要创建新档案？', message: '发现同名或重复档案。允许不同人物同名，创建后不会合并现有档案。', confirmLabel: '仍然创建', cancelLabel: '返回修改'});
        if (proceed) retryDuplicate = true;
        else createStatus.textContent = '已返回修改，未创建档案。';
      } else createStatus.textContent = error.message;
    } finally { busy(false); }
    if (retryDuplicate) await submitCreatePlayer(true);
  }
  createForm.addEventListener('submit', event => { event.preventDefault(); submitCreatePlayer(false); });
  for (const id of ['playerCreateCancel', 'playerCreateClose']) {
    document.getElementById(id).setAttribute('data-ui-dialog-close', '');
  }

  /* ---------- Dialog wiring ---------- */
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-edit-table]');
    if (button) { event.stopPropagation(); open(button.dataset.editTable, button.dataset.editId); }
  });
  document.addEventListener('click', event => {
    if (!enabled) return;
    const target = event.target.closest('[data-object-table]');
    if (!target || event.target.closest('[data-edit-table],select,a,input,textarea,[data-player-id],[data-table-player],.no-object-edit')) return;
    if (event.target.closest('button') && !event.target.closest('button[data-object-table]')) return;
    open(target.dataset.objectTable, target.dataset.objectId);
  });
  document.addEventListener('keydown', event => {
    if (!enabled || !['Enter', ' '].includes(event.key)) return;
    const target = event.target.closest('[data-object-table]');
    if (!target || event.target.closest('button,select,a,input,textarea')) return;
    event.preventDefault(); open(target.dataset.objectTable, target.dataset.objectId);
  });
  cancel.onclick = requestClose;
  saveNext.onclick = () => { wantNextFlag = true; form.requestSubmit(); setTimeout(() => { wantNextFlag = false; }, 0); };
  async function nextMatchId() {
    const record = activeSession?.record; if (!record?.edition_id) return null;
    const dataClient = window.GoStatsDataClient;
    const data = window.ALL_TOURNAMENTS_DATA?.[record.edition_id]
      || (dataClient ? await dataClient.ensureEdition(record.edition_id).catch(() => null) : null);
    if (!data) return null;
    const ordered = data.rounds.slice().sort((a, b) => a.round_order - b.round_order)
      .flatMap(round => round.matches.slice().sort((a, b) => (a.match_number || 0) - (b.match_number || 0)));
    const index = ordered.findIndex(match => match.id === record.id);
    return index >= 0 ? ordered[index + 1]?.id || null : null;
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); requestClose(); });
  dialog.addEventListener('close', () => { activeSession = null; lastEditorFocus?.focus?.(); lastEditorFocus = null; });
  form.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); wantNextFlag = false; form.requestSubmit(); } });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!activeSession || saving) return;
    const wantNext = wantNextFlag; wantNextFlag = false;
    const nextId = wantNext ? await nextMatchId() : null;
    const response = await activeSession.save({close: true, next: wantNext});
    if (response.saved) {
      if (wantNext && nextId) { notify((response.message || '已保存。') + ' 正在打开下一局…'); setTimeout(() => open('matches', nextId), 80); }
      else notify((response.message || '已保存。') + (wantNext ? ' 已是本届最后一局。' : ''));
    }
  });
  document.addEventListener('change', async event => {
    const selectEl = event.target.closest('.quick-result'); if (!selectEl || !enabled || saving) return;
    const original = selectEl.dataset.originalWinner || '';
    try {
      busy(true); notify('正在核对联动影响…'); const data = await api('/api/records/matches/' + encodeURIComponent(selectEl.dataset.quickMatchId));
      const winner = selectEl.value || null;
      if (winner === data.record.winner_id) { notify('胜者没有变化。'); return; }
      const fields = winner ? {winner_id: winner, match_status: 'decided', result_type: '胜', result_detail: '胜', result_note: null, moves_count: null, series_winner_id: null, series_score: null}
        : {winner_id: null, match_status: 'pending', result_type: null, result_detail: null, result_note: null, moves_count: null, series_winner_id: null, series_score: null};
      if (!(await confirmImpact('matches', selectEl.dataset.quickMatchId, fields))) { selectEl.value = original; notify('已取消，未修改本局。'); return; }
      notify('正在保存胜者并更新对阵…');
      const response = await persist('matches', selectEl.dataset.quickMatchId, data.revision, fields); notify(response.message); if (response.sync) renderSyncStatus(response.sync);
    } catch (error) { selectEl.value = original; notify(error.message); } finally { busy(false); }
  });

  async function saveDrawOrder(orderedItems) {
    if (!enabled || saving || !Array.isArray(orderedItems) || !orderedItems.length) return {saved: false};
    try {
      busy(true);
      notify('正在保存同日签位顺序…');
      const matchIds = orderedItems.map(item => item.id);
      const loaded = await api('/api/matches/batch/load', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata?.token || ''},
        body: JSON.stringify({match_ids: matchIds})
      });
      const byId = new Map((loaded.matches || []).map(m => [m.id, m]));
      const edits = [];
      for (const item of orderedItems) {
        const current = byId.get(item.id);
        if (!current) continue;
        if (current.protected) throw new Error(current.protected_reason || '受保护对局不能调整签位顺序。');
        if (current.draw_order !== item.draw_order) {
          edits.push({id: item.id, revision: current.revision, fields: {draw_order: item.draw_order}});
        }
      }
      if (!edits.length) { notify('签位顺序未变化。'); return {saved: false}; }
      const requestToken = 'draw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const response = await api('/api/matches/batch/save', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata?.token || ''},
        body: JSON.stringify({
          edits,
          request_token: requestToken,
          data_version: loaded.data_version,
          policy_version: loaded.policy_version
        })
      });
      if (response.saved && !response.refresh_pending && response.snapshot) {
        try { window.refreshViewerData(response.snapshot); } catch (_) { response.refresh_pending = true; }
      }
      if (response.refresh_pending) markPageSyncFailed();
      else if (response.sync) renderSyncStatus(response.sync);
      notify(response.refresh_pending ? '已保存到数据库 · 页面同步失败，请点“重新同步页面”。' : '已保存同日签位顺序。');
      return response;
    } catch (error) {
      notify('调整签位顺序失败：' + error.message);
      return {saved: false, error: error.message};
    } finally {
      busy(false);
    }
  }

  window.GoViewerEditor = {
    button: (table, id, labelText) => `<button type="button" class="btn edit-only edit-record-btn" data-edit-table="${E(table)}" data-edit-id="${E(id)}">${E(labelText)}</button>`,
    enabled: () => enabled,
    open, embed, openCreatePlayer,
    confirmDiscard: () => askConfirm({title: '放弃未保存的录入内容？', message: '当前录入或编辑内容尚未保存，关闭后会丢失。', confirmLabel: '放弃内容', cancelLabel: '继续编辑', danger: true}),
    metadata: () => metadata,
    quick: m => m.review_locked ? '<span class="edit-only">用户指定保留</span>' : m.isSeries || m.isFinalSeries ? '' : `<select class="quick-result edit-only" aria-label="选择本局胜者" data-quick-match-id="${E(m.id)}" data-ready="${M.participants(m).filter(p => p.id).length === 2 ? '1' : '0'}" ${M.participants(m).filter(p => p.id).length === 2 ? '' : 'disabled'} data-original-winner="${E(m.winner_id || '')}"><option value="">胜者待定</option>${M.participants(m).filter(p => p.id).map(p => `<option value="${E(p.id)}" ${m.winner_id === p.id ? 'selected' : ''}>${E(p.name_zh)}胜</option>`).join('')}</select>`,
    api, playerPicker, playerLabel, setPickerFlag, buildMatchResult, METHODS: MATCH_METHODS,
    ruleRegime, methodsFor, saveDrawOrder,
    askConfirm, showImpact, notify, loadSyncStatus, renderSyncStatus
  };
})();
