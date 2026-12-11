/* Batch match editor: multi-row editing, keyboard navigation, draft state, preview and atomic batch saving. */
(function () {
  const M = window.GoViewerModel, E = M.escape;
  const dialog = document.getElementById('batchEditorDialog');
  if (!dialog) return;

  const tableBody = document.getElementById('batchTableBody');
  const scopeLabel = document.getElementById('batchEditorScope');
  const onlyModifiedBox = document.getElementById('batchOnlyModified');
  const modifiedBadge = document.getElementById('batchModifiedBadge');
  const pageInfo = document.getElementById('batchPageInfo');
  const prevBtn = document.getElementById('batchPrev');
  const nextBtn = document.getElementById('batchNext');
  const closeBtn = document.getElementById('batchClose');
  const cancelBtn = document.getElementById('batchCancel');
  const saveBtn = document.getElementById('batchSave');
  const dirtyStatus = document.getElementById('batchDirtyStatus');
  const errorSummary = document.getElementById('batchErrorSummary');

  const PAGE_SIZE = 50;
  let drafts = [];
  let rostersByEdition = {};
  let currentScope = {};
  let page = 0;
  let saving = false;
  let dataVersion = null;
  let policyVersion = null;

  function editorMeta() {
    return window.GoViewerEditor?.metadata() || {};
  }

  function playerName(id) {
    if (!id) return '';
    const p = editorMeta().players?.find(x => x.id === id);
    return p?.name_zh || id;
  }

  function initialMethodOf(m) {
    const rules = m.rules || currentScope?.rules;
    const methods = window.GoViewerEditor?.methodsFor ? window.GoViewerEditor.methodsFor(rules, m.result_unit) : (window.GoViewerEditor?.METHODS || []);
    if (m.result_method === 'points') return 'points_' + (m.result_unit || (window.GoViewerEditor?.ruleRegime?.(rules) === 'ing' ? '点' : window.GoViewerEditor?.ruleRegime?.(rules) === 'chinese' ? '子' : '目'));
    if (methods.some(x => x[0] === m.result_method)) return m.result_method;
    return m.result_detail ? 'custom' : 'unknown';
  }

  function isDraftDirty(d) {
    const c = d.current;
    const o = d.original;
    if (c.player_a_id !== (o.player_a_id || '')) return true;
    if (c.player_b_id !== (o.player_b_id || '')) return true;
    if (c.colors !== o.colors) return true;
    if (c.match_status !== o.match_status) return true;
    const origWinnerSlot = (o.winner_id === o.player_a_id && o.player_a_id ? 'a' :
                            (o.winner_id === o.player_b_id && o.player_b_id ? 'b' : ''));
    if (c.winner_slot !== origWinnerSlot) return true;
    if (c.method !== o.initialMethod) return true;
    if (c.margin !== (o.result_margin || '')) return true;
    if (c.custom_detail !== (o.result_detail || '')) return true;
    if (c.date !== (o.date || '')) return true;
    return false;
  }

  function validateDraft(draft) {
    const errors = {};
    const c = draft.current;
    if (draft.protected) {
      draft.errors = {};
      return true;
    }
    if (c.colors !== 'unknown') {
      if (!c.player_a_id || !c.player_b_id) {
        errors.colors = '指定黑白前须同时指定双方棋手。';
      }
    }
    if (c.player_a_id && c.player_b_id && c.player_a_id === c.player_b_id) {
      errors.player_b = '对局双方须为两名不同棋手。';
    }
    if (c.match_status === 'decided') {
      if (!c.winner_slot) {
        errors.result = '“有胜负”须选择胜者（A胜或B胜）。';
      }
      if (c.method && c.method.startsWith('points_')) {
        const val = Number(c.margin);
        if (!Number.isFinite(val) || val <= 0) {
          errors.margin = '胜差须为正数。';
        }
      }
    }
    if (c.date) {
      const v = c.date.trim();
      if (!/^\d{4}(?:-\d{1,2}(?:-\d{1,2})?)?$/.test(v)) {
        errors.date = '日期格式须为 YYYY、YYYY-MM 或 YYYY-MM-DD。';
      } else {
        const parts = v.split('-');
        const y = parseInt(parts[0], 10);
        const m = parts[1] ? parseInt(parts[1], 10) : 1;
        const d = parts[2] ? parseInt(parts[2], 10) : 1;
        if (y < 1900 || y > 2100 || m < 1 || m > 12) {
          errors.date = '日期超出有效范围。';
        } else {
          const lastDay = new Date(y, m, 0).getDate();
          if (d < 1 || d > lastDay) {
            errors.date = '日期中的天数无效。';
          }
        }
      }
    }
    draft.errors = errors;
    return Object.keys(errors).length === 0;
  }

  function countDirty() {
    return drafts.filter(d => d.dirty).length;
  }

  function countErrors() {
    let count = 0;
    for (const d of drafts) {
      if (d.dirty && Object.keys(d.errors || {}).length > 0) {
        count += Object.keys(d.errors).length;
      }
    }
    return count;
  }

  function updateFooter() {
    const dirty = countDirty();
    const errs = countErrors();
    dirtyStatus.textContent = `已修改 ${dirty} 局（共 ${drafts.length} 局）`;
    modifiedBadge.textContent = String(dirty);
    saveBtn.disabled = saving || dirty === 0;
    saveBtn.textContent = `保存全部修改 (${dirty}局)`;

    if (errs > 0) {
      errorSummary.hidden = false;
      errorSummary.innerHTML = `<span class="batch-error-summary-btn" role="button" tabindex="0">⚠️ 存在 ${errs} 处错误，点击定位第一处错误</span>`;
    } else {
      errorSummary.hidden = true;
      errorSummary.innerHTML = '';
    }
  }

  function visibleDrafts() {
    if (onlyModifiedBox.checked) {
      return drafts.filter(d => d.dirty);
    }
    return drafts;
  }

  function renderPage() {
    const list = visibleDrafts();
    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    page = Math.min(Math.max(0, page), totalPages - 1);
    window.GoViewerUI.pager.update({prev: prevBtn, next: nextBtn, info: pageInfo}, {
      page: page + 1, pages: totalPages, total: list.length,
      labels: {info: (current, pages, total) => `第 ${current} / ${pages} 页（共 ${total} 局）`},
      onPageChange(target) { page = target - 1; renderPage(); },
    });

    const slice = list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    tableBody.innerHTML = '';

    if (!slice.length) {
      tableBody.innerHTML = `<tr><td colspan="9" class="table-empty">${onlyModifiedBox.checked ? '暂无已修改的棋局。' : '没有匹配的对局。'}</td></tr>`;
      return;
    }

    const methods = window.GoViewerEditor?.METHODS || [];

    slice.forEach((draft, idx) => {
      const globalIndex = page * PAGE_SIZE + idx;
      const tr = document.createElement('tr');
      tr.id = `batch_row_${draft.id}`;
      tr.dataset.matchId = draft.id;
      if (draft.dirty) tr.classList.add('batch-row-dirty');
      if (draft.protected) tr.classList.add('batch-row-locked');

      const isLocked = draft.protected;
      const c = draft.current;

      // Col 1: Num
      const tdNum = document.createElement('td');
      tdNum.className = 'col-num';
      tdNum.textContent = String(globalIndex + 1);

      // Col 2: Info
      const tdInfo = document.createElement('td');
      tdInfo.className = 'col-info';
      tdInfo.innerHTML = `<strong>${E(draft.meta.tournament_short_name)} ${E(M.editionLabel(draft.meta))}</strong><br><small class="text-muted">${E(draft.meta.round_name)} · ${E(draft.meta.bracket_code)}</small>${isLocked ? `<br><span class="table-badge table-badge-locked" title="${E(draft.protected_reason)}">用户指定保留，排除纠错</span>` : ''}`;

      // Col 3: Player A
      const tdA = document.createElement('td');
      tdA.className = 'col-player';
      const roster = rostersByEdition[draft.meta.edition_id] || [];
      const pickerA = window.GoViewerEditor.playerPicker(`player_a_${draft.id}`, c.player_a_id, roster, {
        id: `batch_player_a_${draft.id}`,
        placeholder: '棋手A',
        disabled: isLocked,
        className: draft.errors?.player_a ? 'batch-cell-error' : (c.player_a_id !== (draft.original.player_a_id || '') ? 'batch-cell-dirty' : ''),
        onChoose: player => {
          const oldA = c.player_a_id;
          c.player_a_id = player ? player.id : '';
          if (oldA !== c.player_a_id) {
            c.winner_slot = '';
            c.winner_id = '';
            if (c.match_status === 'decided') c.match_status = 'pending';
          }
          onDraftChanged(draft);
          renderRow(draft);
        }
      });
      tdA.append(pickerA.pickerBox || pickerA);
      if (draft.errors?.player_a) {
        const errA = document.createElement('div'); errA.className = 'batch-error-text'; errA.textContent = draft.errors.player_a;
        tdA.append(errA);
      }

      // Col 4: Player B
      const tdB = document.createElement('td');
      tdB.className = 'col-player';
      const pickerB = window.GoViewerEditor.playerPicker(`player_b_${draft.id}`, c.player_b_id, roster, {
        id: `batch_player_b_${draft.id}`,
        placeholder: '棋手B',
        disabled: isLocked,
        className: draft.errors?.player_b ? 'batch-cell-error' : (c.player_b_id !== (draft.original.player_b_id || '') ? 'batch-cell-dirty' : ''),
        onChoose: player => {
          const oldB = c.player_b_id;
          c.player_b_id = player ? player.id : '';
          if (oldB !== c.player_b_id) {
            c.winner_slot = '';
            c.winner_id = '';
            if (c.match_status === 'decided') c.match_status = 'pending';
          }
          onDraftChanged(draft);
          renderRow(draft);
        }
      });
      tdB.append(pickerB.pickerBox || pickerB);
      if (draft.errors?.player_b) {
        const errB = document.createElement('div'); errB.className = 'batch-error-text'; errB.textContent = draft.errors.player_b;
        tdB.append(errB);
      }

      // Col 5: Colors
      const tdColor = document.createElement('td');
      tdColor.className = 'col-color';
      const selColor = document.createElement('select');
      selColor.id = `batch_colors_${draft.id}`;
      selColor.disabled = isLocked;
      if (c.colors !== draft.original.colors) selColor.classList.add('batch-cell-dirty');
      if (draft.errors?.colors) selColor.classList.add('batch-cell-error');
      selColor.innerHTML = '<option value="a_black">A执黑</option><option value="a_white">A执白</option><option value="unknown">未载</option>';
      selColor.value = c.colors;
      selColor.onchange = () => {
        c.colors = selColor.value;
        onDraftChanged(draft);
        renderRow(draft);
      };
      tdColor.append(selColor);
      if (draft.errors?.colors) {
        const errCol = document.createElement('div'); errCol.className = 'batch-error-text'; errCol.textContent = draft.errors.colors;
        tdColor.append(errCol);
      }

      // Col 6: Result
      const tdRes = document.createElement('td');
      tdRes.className = 'col-result';
      const selRes = document.createElement('select');
      selRes.id = `batch_status_${draft.id}`;
      selRes.disabled = isLocked;
      const origResKey = (draft.original.match_status === 'no_result' ? 'no_result' :
                          draft.original.match_status === 'scheduled' ? 'scheduled' :
                          draft.original.match_status === 'pending' ? 'pending' :
                          draft.original.winner_id === draft.original.player_a_id ? 'a_win' :
                          draft.original.winner_id === draft.original.player_b_id ? 'b_win' : 'pending');
      const curResKey = (c.match_status === 'no_result' ? 'no_result' :
                         c.match_status === 'scheduled' ? 'scheduled' :
                         c.match_status === 'pending' ? 'pending' :
                         c.winner_slot === 'a' ? 'a_win' :
                         c.winner_slot === 'b' ? 'b_win' : 'pending');
      if (curResKey !== origResKey) selRes.classList.add('batch-cell-dirty');
      if (draft.errors?.result) selRes.classList.add('batch-cell-error');

      selRes.innerHTML = '<option value="a_win">A胜</option><option value="b_win">B胜</option><option value="no_result">无胜负</option><option value="scheduled">待赛</option><option value="pending">赛果待补</option>';
      selRes.value = curResKey;
      selRes.onchange = () => {
        const val = selRes.value;
        if (val === 'a_win') {
          c.match_status = 'decided'; c.winner_slot = 'a'; c.winner_id = c.player_a_id;
        } else if (val === 'b_win') {
          c.match_status = 'decided'; c.winner_slot = 'b'; c.winner_id = c.player_b_id;
        } else if (val === 'no_result') {
          c.match_status = 'no_result'; c.winner_slot = ''; c.winner_id = '';
        } else if (val === 'scheduled') {
          c.match_status = 'scheduled'; c.winner_slot = ''; c.winner_id = '';
        } else {
          c.match_status = 'pending'; c.winner_slot = ''; c.winner_id = '';
        }
        onDraftChanged(draft);
        renderRow(draft);
      };
      tdRes.append(selRes);
      const hint = document.createElement('div');
      hint.className = 'batch-winner-hint';
      if (c.winner_slot === 'a') hint.textContent = `${playerName(c.player_a_id) || 'A'} 胜`;
      else if (c.winner_slot === 'b') hint.textContent = `${playerName(c.player_b_id) || 'B'} 胜`;
      else if (c.match_status === 'no_result') hint.textContent = '无胜负';
      else if (c.match_status === 'scheduled') hint.textContent = '待赛';
      else hint.textContent = '赛果待补';
      tdRes.append(hint);
      if (draft.errors?.result) {
        const errR = document.createElement('div'); errR.className = 'batch-error-text'; errR.textContent = draft.errors.result;
        tdRes.append(errR);
      }

      // Col 7: Method & Margin
      const tdMethod = document.createElement('td');
      tdMethod.className = 'col-method';
      const mWrap = document.createElement('div');
      mWrap.className = 'batch-method-grid';

      const selMethod = document.createElement('select');
      selMethod.id = `batch_method_${draft.id}`;
      selMethod.disabled = isLocked || c.match_status !== 'decided';
      if (c.method !== draft.original.initialMethod) selMethod.classList.add('batch-cell-dirty');
      const rowRules = draft.meta?.rules || currentScope?.rules;
      const rowMethods = window.GoViewerEditor?.methodsFor ? window.GoViewerEditor.methodsFor(rowRules, draft.original.result_unit) : methods;
      selMethod.innerHTML = rowMethods.map(([val, label]) => `<option value="${val}">${label}</option>`).join('');
      selMethod.value = c.method || 'unknown';
      selMethod.onchange = () => {
        c.method = selMethod.value;
        if (c.method.startsWith('points_') && !c.margin) {
          const reg = window.GoViewerEditor?.ruleRegime?.(rowRules);
          c.margin = reg === 'ing' ? '1' : reg === 'chinese' ? '0.75' : '0.5';
        }
        onDraftChanged(draft);
        renderRow(draft);
      };
      mWrap.append(selMethod);

      const isPoints = c.method && c.method.startsWith('points_');
      const isCustom = c.method === 'custom';

      if (isPoints) {
        const inpMargin = document.createElement('input');
        inpMargin.type = 'number';
        inpMargin.step = 'any';
        inpMargin.min = '0';
        inpMargin.id = `batch_margin_${draft.id}`;
        inpMargin.placeholder = '胜差';
        inpMargin.value = c.margin || '';
        inpMargin.disabled = isLocked || c.match_status !== 'decided';
        if (c.margin !== (draft.original.result_margin || '')) inpMargin.classList.add('batch-cell-dirty');
        if (draft.errors?.margin) inpMargin.classList.add('batch-cell-error');
        inpMargin.oninput = () => {
          c.margin = inpMargin.value;
          onDraftChanged(draft);
        };
        mWrap.append(inpMargin);
      } else if (isCustom) {
        const inpCustom = document.createElement('input');
        inpCustom.type = 'text';
        inpCustom.id = `batch_custom_${draft.id}`;
        inpCustom.placeholder = '原赛果文字';
        inpCustom.value = c.custom_detail || '';
        inpCustom.disabled = isLocked || c.match_status !== 'decided';
        if (c.custom_detail !== (draft.original.result_detail || '')) inpCustom.classList.add('batch-cell-dirty');
        inpCustom.oninput = () => {
          c.custom_detail = inpCustom.value;
          onDraftChanged(draft);
        };
        mWrap.append(inpCustom);
      }

      tdMethod.append(mWrap);
      if (draft.errors?.margin) {
        const errM = document.createElement('div'); errM.className = 'batch-error-text'; errM.textContent = draft.errors.margin;
        tdMethod.append(errM);
      }

      // Col 8: Date
      const tdDate = document.createElement('td');
      tdDate.className = 'col-date';
      const inpDate = document.createElement('input');
      inpDate.type = 'text';
      inpDate.id = `batch_date_${draft.id}`;
      inpDate.placeholder = 'YYYY[-MM[-DD]]';
      inpDate.value = c.date || '';
      inpDate.disabled = isLocked;
      if (c.date !== (draft.original.date || '')) inpDate.classList.add('batch-cell-dirty');
      if (draft.errors?.date) inpDate.classList.add('batch-cell-error');
      inpDate.oninput = () => {
        c.date = inpDate.value;
        onDraftChanged(draft);
      };
      tdDate.append(inpDate);
      if (draft.errors?.date) {
        const errD = document.createElement('div'); errD.className = 'batch-error-text'; errD.textContent = draft.errors.date;
        tdDate.append(errD);
      }

      // Col 9: Action
      const tdAct = document.createElement('td');
      tdAct.className = 'col-action';
      const btnReset = document.createElement('button');
      btnReset.type = 'button';
      btnReset.className = 'btn btn-sm batch-row-reset';
      btnReset.id = `batch_reset_${draft.id}`;
      btnReset.textContent = '恢复';
      btnReset.disabled = isLocked || !draft.dirty;
      btnReset.onclick = () => {
        resetDraft(draft);
        renderRow(draft);
      };
      tdAct.append(btnReset);

      tr.append(tdNum, tdInfo, tdA, tdB, tdColor, tdRes, tdMethod, tdDate, tdAct);
      tableBody.append(tr);
    });
  }

  function renderRow(draft) {
    const existingTr = document.getElementById(`batch_row_${draft.id}`);
    if (!existingTr) {
      renderPage();
      return;
    }
    const idx = visibleDrafts().findIndex(d => d.id === draft.id);
    if (idx < 0) {
      renderPage();
      return;
    }
    // Re-render single page for consistent layout
    renderPage();
  }

  function onDraftChanged(draft) {
    draft.dirty = isDraftDirty(draft);
    validateDraft(draft);
    updateFooter();
  }

  function resetDraft(draft) {
    const o = draft.original;
    draft.current = {
      player_a_id: o.player_a_id || '',
      player_b_id: o.player_b_id || '',
      colors: o.colors,
      match_status: o.match_status,
      winner_slot: (o.winner_id === o.player_a_id && o.player_a_id ? 'a' :
                    (o.winner_id === o.player_b_id && o.player_b_id ? 'b' : '')),
      winner_id: o.winner_id || '',
      method: o.initialMethod,
      margin: o.result_margin || (o.initialMethod.startsWith('points_') ? '0.5' : ''),
      custom_detail: o.result_detail || '',
      date: o.date || ''
    };
    draft.dirty = false;
    draft.errors = {};
    updateFooter();
  }

  function buildDbPatch(draft) {
    const c = draft.current;
    const orig = draft.original;
    const patch = {};

    let black_id = null, white_id = null, p1_id = null, p2_id = null;
    if (c.colors === 'a_black') {
      black_id = c.player_a_id || null;
      white_id = c.player_b_id || null;
    } else if (c.colors === 'a_white') {
      black_id = c.player_b_id || null;
      white_id = c.player_a_id || null;
    } else {
      p1_id = c.player_a_id || null;
      p2_id = c.player_b_id || null;
    }
    patch.black_player_id = black_id;
    patch.white_player_id = white_id;
    patch.participant_1_id = p1_id;
    patch.participant_2_id = p2_id;

    for (const side of ['black', 'white']) {
      const newPlayer = patch[side + '_player_id'];
      if (newPlayer !== orig[side + '_player_id']) {
        const oldSide = orig.black_player_id === newPlayer ? 'black' : (orig.white_player_id === newPlayer ? 'white' : null);
        patch[side + '_rank'] = oldSide ? orig[oldSide + '_rank'] : null;
        patch[side + '_association'] = oldSide ? orig[oldSide + '_association'] : null;
      }
    }

    patch.match_status = c.match_status;
    if (c.match_status === 'decided') {
      const winnerId = c.winner_slot === 'a' ? c.player_a_id : c.winner_slot === 'b' ? c.player_b_id : null;
      patch.winner_id = winnerId;
      const winnerColor = winnerId ? (winnerId === patch.black_player_id ? 'black' : winnerId === patch.white_player_id ? 'white' : null) : null;
      const res = window.GoViewerEditor.buildMatchResult({
        winnerColor,
        method: c.method,
        margin: c.margin,
        customDetail: c.custom_detail,
        row: orig,
        rules: draft.meta?.rules || currentScope?.rules
      });
      patch.result_type = res.result_type;
      patch.result_detail = res.result_detail;
      patch.result_method = res.result_method;
      patch.result_margin = res.result_margin;
      patch.result_unit = res.result_unit;
    } else if (c.match_status === 'no_result') {
      patch.winner_id = null;
      patch.result_type = '无胜负';
      patch.result_detail = '无胜负';
      patch.result_method = 'no_result';
      patch.result_margin = null;
      patch.result_unit = null;
    } else {
      patch.winner_id = null;
      patch.result_type = null;
      patch.result_detail = null;
      patch.result_method = 'unknown';
      patch.result_margin = null;
      patch.result_unit = null;
      patch.moves_count = null;
      patch.series_winner_id = null;
      patch.series_score = null;
    }

    patch.date = c.date ? c.date.trim() : null;

    const diff = {};
    for (const [k, v] of Object.entries(patch)) {
      const origVal = orig[k] ?? null;
      const newVal = v ?? null;
      if (origVal !== newVal) {
        diff[k] = v;
      }
    }
    return diff;
  }

  async function open(scope = {}) {
    if (!window.GoViewerEditor?.enabled()) {
      const msg = '请先开启编辑模式。';
      window.GoViewerEditor?.notify?.(msg);
      const notice = document.getElementById('viewerNotice');
      if (notice) notice.textContent = msg;
      return;
    }
    currentScope = scope;
    page = 0;
    saving = false;
    onlyModifiedBox.checked = false;

    scopeLabel.textContent = '正在读取棋局数据…';
    tableBody.innerHTML = '<tr><td colspan="9" class="table-empty">正在读取棋局…</td></tr>';
    dialog.showModal();

    try {
      const meta = window.GoViewerEditor.metadata();
      const token = meta.token;
      const data = await window.GoViewerEditor.api('/api/matches/batch/load', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Editor-Token': token},
        body: JSON.stringify(scope)
      });

      rostersByEdition = data.rosters || {};
      dataVersion = data.data_version;
      policyVersion = data.policy_version;

      drafts = (data.matches || []).map(m => {
        const initialMethod = initialMethodOf(m);
        const original = {
          ...m,
          initialMethod
        };
        const current = {
          player_a_id: m.player_a_id || '',
          player_b_id: m.player_b_id || '',
          colors: m.colors || 'unknown',
          match_status: m.match_status || 'scheduled',
          winner_slot: (m.winner_id === m.player_a_id && m.player_a_id ? 'a' :
                        (m.winner_id === m.player_b_id && m.player_b_id ? 'b' : '')),
          winner_id: m.winner_id || '',
          method: initialMethod,
          margin: m.result_margin || (initialMethod.startsWith('points_') ? '0.5' : ''),
          custom_detail: m.result_detail || '',
          date: m.date || ''
        };
        return {
          id: m.id,
          original,
          current,
          revision: m.revision,
          protected: Boolean(m.protected),
          protected_reason: m.protected_reason || '',
          meta: {
            tournament_short_name: m.tournament_short_name,
            edition_number: m.edition_number,
            year: m.year,
            round_name: m.round_name,
            bracket_code: m.bracket_code,
            edition_id: m.edition_id,
            rules: m.rules || '',
            finals_type: m.finals_type || '',
          },
          dirty: false,
          errors: {}
        };
      });

      // Format scope description
      let scopeDesc = `共 ${drafts.length} 局`;
      if (scope.edition_id) {
        const first = drafts[0];
        if (first) scopeDesc = `${first.meta.tournament_short_name} ${M.editionLabel(first.meta)} · 共 ${drafts.length} 局`;
      }
      scopeLabel.textContent = scopeDesc;

      updateFooter();
      renderPage();
    } catch (err) {
      scopeLabel.textContent = '读取失败';
      tableBody.innerHTML = `<tr><td colspan="9" class="table-empty">读取失败：${E(err.message)}</td></tr>`;
    }
  }

  async function requestClose() {
    if (saving) return;
    if (countDirty() > 0) {
      const discard = await window.GoViewerEditor.askConfirm({
        title: '放弃未保存的批量修改？',
        message: `当前有 ${countDirty()} 局未保存的批量修改，关闭后将丢失这些内容。`,
        confirmLabel: '放弃修改',
        cancelLabel: '继续编辑',
        danger: true
      });
      if (!discard) return;
    }
    dialog.close();
  }

  function jumpToFirstError() {
    for (const d of drafts) {
      if (d.dirty && Object.keys(d.errors || {}).length > 0) {
        const list = visibleDrafts();
        const idx = list.findIndex(x => x.id === d.id);
        if (idx >= 0) {
          page = Math.floor(idx / PAGE_SIZE);
          renderPage();
          const tr = document.getElementById(`batch_row_${d.id}`);
          if (tr) {
            tr.scrollIntoView({block: 'center'});
            const firstErrField = Object.keys(d.errors)[0];
            const selector = {
              player_a: `#batch_player_a_${d.id}_search`,
              player_b: `#batch_player_b_${d.id}_search`,
              colors: `#batch_colors_${d.id}`,
              result: `#batch_status_${d.id}`,
              margin: `#batch_margin_${d.id}`,
              date: `#batch_date_${d.id}`
            }[firstErrField];
            if (selector) {
              const el = tr.querySelector(selector);
              if (el) el.focus();
            }
          }
        }
        return;
      }
    }
  }

  async function submitBatch() {
    if (saving) return;
    let hasErr = false;
    for (const d of drafts) {
      if (d.dirty) {
        if (!validateDraft(d)) hasErr = true;
      }
    }
    updateFooter();

    if (hasErr) {
      jumpToFirstError();
      return;
    }

    const dirtyDrafts = drafts.filter(d => d.dirty);
    if (!dirtyDrafts.length) return;

    const edits = [];
    for (const d of dirtyDrafts) {
      const fields = buildDbPatch(d);
      if (Object.keys(fields).length > 0) {
        edits.push({
          id: d.id,
          revision: d.revision,
          fields
        });
      }
    }

    if (!edits.length) {
      window.GoViewerEditor.notify('内容没有实际变化。');
      return;
    }

    saving = true;
    updateFooter();
    dirtyStatus.textContent = '正在计算影响与联动…';

    try {
      const meta = window.GoViewerEditor.metadata();
      const token = meta.token;

      // 1. Preview
      const preview = await window.GoViewerEditor.api('/api/matches/batch/preview', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Editor-Token': token},
        body: JSON.stringify({edits, data_version: dataVersion, policy_version: policyVersion})
      });

      // 2. Confirm
      let confirmed = false;
      if (preview.has_impact) {
        confirmed = await window.GoViewerEditor.showImpact(preview);
      } else {
        confirmed = await window.GoViewerEditor.askConfirm({
          title: '确认保存批量修改？',
          message: `共修改 ${edits.length} 局对局资料，保存后将直接写入数据库并同步页面。`,
          confirmLabel: '确认保存',
          cancelLabel: '返回修改'
        });
      }

      if (!confirmed) {
        dirtyStatus.textContent = '已取消保存。';
        return;
      }

      // 3. Save
      dirtyStatus.textContent = '正在写入数据库并同步资料…';
      const request_token = 'batch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const result = await window.GoViewerEditor.api('/api/matches/batch/save', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Editor-Token': token},
        body: JSON.stringify({edits, request_token, data_version: dataVersion, policy_version: policyVersion})
      });

      if (result.saved) {
        window.GoViewerEditor.notify(result.message);
        if (result.snapshot) {
          window.refreshViewerData(result.snapshot);
        }
        if (result.sync) {
          window.GoViewerEditor.renderSyncStatus?.(result.sync);
        }
        dialog.close();
      } else {
        dirtyStatus.textContent = result.message || '未保存。';
      }
    } catch (err) {
      dirtyStatus.textContent = `保存失败：${err.message}`;
    } finally {
      saving = false;
      updateFooter();
    }
  }

  // Event bindings
  onlyModifiedBox.onchange = () => { page = 0; renderPage(); };
  closeBtn.onclick = requestClose;
  cancelBtn.onclick = requestClose;
  saveBtn.onclick = submitBatch;
  errorSummary.onclick = jumpToFirstError;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    requestClose();
  });

  window.GoViewerBatchEditor = {
    open,
    close: requestClose,
    isOpen: () => dialog.open
  };
})();
