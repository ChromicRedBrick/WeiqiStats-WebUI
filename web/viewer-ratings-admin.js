/* 等级分后台管理模块（仅本地模式加载）：导入、候选治理与批次管理。 */
(function (root) {
  'use strict';

  function create(ctx) {
    const {
      esc, chartIcon, apiGet, apiPost, loadSystems, loadMonths,
      switchTab, setRatingsStatus, confirmRatingsAction,
      searchPlayerDirectory, bindPlayerSuggestions,
      buildPlayerProfileHref, playerProfileLinkHtml,
      getCurrentSystem, getViewVersion,
      getCandidatePage, setCandidatePage, getCandidateLimit,
      syncWorkspaceUrlState, renderTabs,
    } = ctx;

    async function renderImportView() {
      const content = document.getElementById('ratingsContent');
      const version = getViewVersion();
      const currentSystem = getCurrentSystem();
      const systems = await loadSystems();

      if (version !== getViewVersion()) return;
      content.innerHTML = `
        <div class="ratings-import-container">
          <div class="ratings-import-header">
            <h3>${chartIcon('download', 18)} 等级分数据文件导入与月度导出</h3>
            <p class="ratings-import-desc">支持导入 Excel 文件（.xlsx, .xls）与标准 CSV 文件，自动识别月份并生成可撤销批次。</p>
          </div>

          <div class="ratings-import-cards-grid">
            <!-- 卡片 1：文件导入与预检 -->
            <div class="ratings-card ratings-import-card">
              <div class="ratings-card-header">
                <h4>1. 数据文件导入 (Excel / CSV)</h4>
              </div>
              <div class="ratings-card-body">
                <div class="ratings-form-row">
                  <label>目标等级分体系
                    <select id="selImportSystem" class="ratings-select">
                      ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)}</option>`).join('')}
                    </select>
                  </label>
                </div>

                <div class="ratings-form-row">
                  <label for="fileRatingImport">导入文件</label>
                  <div class="ratings-file-dropzone" id="importDropzone">
                    <input type="file" id="fileRatingImport" class="ratings-file-input" accept=".xlsx,.xls,.csv">
                    <button type="button" class="btn" id="btnChooseImportFile">${chartIcon('folder')} 选择本地文件</button>
                    <span id="txtChosenFileName" class="chosen-filename">可拖入 Excel 或 CSV</span>
                  </div>
                </div>

                <details class="ratings-advanced-path">
                  <summary>服务器文件路径</summary>
                  <div class="ratings-form-row">
                    <label>文件路径
                      <input type="text" id="txtServerImportPath" class="ratings-input">
                    </label>
                  </div>
                </details>

                <div class="ratings-import-actions">
                  <button type="button" class="btn btn-gold" id="btnPreviewImport">${chartIcon('search')} 预检解析文件</button>
                  <button type="button" class="btn btn-gold" id="btnCommitImport" disabled>${chartIcon('zap')} 确认并导入入库</button>
                </div>

                <div id="importStatusNotice" class="ratings-notice-wrap"></div>
              </div>
            </div>

            <!-- 卡片 2：月度 CSV 导出 -->
            <div class="ratings-card ratings-import-card">
              <div class="ratings-card-header">
                <h4>2. 月度等级分 CSV 导出</h4>
              </div>
              <div class="ratings-card-body">
                <p class="ratings-import-desc">选择体系与月份，导出 UTF-8 BOM CSV 明细表。</p>
                <div class="ratings-form-row">
                  <label>体系
                    <select id="selExportSystem" class="ratings-select">
                      ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)}</option>`).join('')}
                    </select>
                  </label>
                </div>
                <div class="ratings-form-row">
                  <label>月份
                    <select id="selExportMonth" class="ratings-select"></select>
                  </label>
                </div>
                <div class="ratings-import-actions">
                  <button type="button" class="btn" id="btnRunMonthExport">${chartIcon('download')} 下载月度 CSV</button>
                </div>
              </div>
            </div>
          </div>

          <!-- 预检详情与样本预览展示区 -->
          <div id="importPreviewSection" class="ratings-card ratings-preview-card" style="display:none;">
            <div class="ratings-card-header ratings-card-header--split">
              <h4>文件预检结果预览</h4>
              <span id="previewMetaBadge" class="badge ratings-preview-badge"></span>
            </div>
            <div class="ratings-card-body">
              <div id="previewMonthsWrap" class="import-months-wrap"></div>
              <div id="previewSamplesWrap" class="import-samples-wrap"></div>
            </div>
          </div>

          <!-- 导入完成结果面板 -->
          <div id="importResultSection" class="ratings-card ratings-result-card" style="display:none;"></div>
        </div>
      `;

      let chosenFile = null;
      let preview = null;
      let sourceVersion = 0;
      let importing = false;

      const fileInput = document.getElementById('fileRatingImport');
      const txtFileName = document.getElementById('txtChosenFileName');
      const txtServerPath = document.getElementById('txtServerImportPath');
      const noticeWrap = document.getElementById('importStatusNotice');
      const previewSection = document.getElementById('importPreviewSection');
      const previewMeta = document.getElementById('previewMetaBadge');
      const monthsWrap = document.getElementById('previewMonthsWrap');
      const samplesWrap = document.getElementById('previewSamplesWrap');
      const resultSection = document.getElementById('importResultSection');
      const btnPreview = document.getElementById('btnPreviewImport');
      const btnCommit = document.getElementById('btnCommitImport');
      const systemSelect = document.getElementById('selImportSystem');
      const isActive = () => version === getViewVersion();
      const invalidatePreview = () => {
        sourceVersion++;
        preview = null;
        btnCommit.disabled = true;
        btnPreview.disabled = false;
        btnPreview.innerHTML = `${chartIcon('search')} 预检解析文件`;
        previewSection.style.display = 'none';
        resultSection.style.display = 'none';
        noticeWrap.replaceChildren();
      };

      const acceptFiles = files => {
        if (!files.length || importing) return;
        invalidatePreview();
        chosenFile = null;
        txtServerPath.value = '';
        const file = files[0];
        if (files.length !== 1 || !/\.(xlsx|xls|csv)$/i.test(file.name)) {
          fileInput.value = '';
          txtFileName.textContent = '未选择文件';
          noticeWrap.innerHTML = '<div class="ratings-error">请选择一个 .xlsx、.xls 或 .csv 文件。</div>';
          return;
        }
        chosenFile = file;
        txtFileName.textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
      };
      document.getElementById('btnChooseImportFile').onclick = () => fileInput.click();
      fileInput.onchange = () => acceptFiles(fileInput.files);
      const dropzone = document.getElementById('importDropzone');
      const enableDrop = event => {
        if (importing || !event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        dropzone.classList.add('is-dragover');
      };
      dropzone.addEventListener('dragenter', enableDrop);
      dropzone.addEventListener('dragover', enableDrop);
      dropzone.addEventListener('dragleave', event => {
        if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove('is-dragover');
      });
      dropzone.addEventListener('drop', event => {
        event.preventDefault();
        dropzone.classList.remove('is-dragover');
        fileInput.value = '';
        acceptFiles(event.dataTransfer?.files || []);
      });

      systemSelect.onchange = invalidatePreview;
      txtServerPath.oninput = () => {
        invalidatePreview();
        if (txtServerPath.value.trim()) {
          chosenFile = null;
          fileInput.value = '';
        }
        if (!chosenFile) txtFileName.textContent = txtServerPath.value.trim() ? '使用服务器端路径' : '未选择文件';
      };

      function readFileBase64(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = reader.result;
            const b64 = dataUrl.split(',')[1];
            resolve(b64);
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }

      const importSource = async (file, serverPath) => file
        ? {file_base64: await readFileBase64(file), file_name: file.name}
        : {source_path: serverPath};

      btnPreview.onclick = async () => {
        invalidatePreview();
        const request = sourceVersion;
        const isCurrent = () => isActive() && request === sourceVersion;
        const system = systemSelect.value;
        const file = chosenFile;
        const serverPath = txtServerPath.value.trim();

        if (!file && !serverPath) {
          noticeWrap.innerHTML = '<div class="ratings-error">请选择文件或输入服务器路径。</div>';
          return;
        }
        btnPreview.disabled = true;
        btnPreview.textContent = '解析中…';

        try {
          const source = await importSource(file, serverPath);
          if (!isCurrent()) return;
          const res = await apiPost('/api/ratings/import/preview', {system, ...source});
          if (!isCurrent()) return;
          if (!res.ok) {
            noticeWrap.innerHTML = `<div class="ratings-error">预检解析失败：${esc((res.errors || []).join('; ') || '未能识别等级分内容')}</div>`;
            return;
          }

          preview = {system, file, serverPath, total: res.total_records};
          previewSection.style.display = 'block';
          previewMeta.textContent = `共识别 ${(res.months || []).length} 个月份，${res.total_records} 条记录`;

          monthsWrap.innerHTML = `
            <div class="ratings-preview-subtitle">包含的月份与记录数（勾选需导入的月份）：</div>
            <div class="import-months-list">
              ${(res.months || []).map(m => `
                <label class="import-month-item">
                  <input type="checkbox" class="chk-import-month" value="${m.month_key}" checked>
                  <span><strong>${esc(m.month_str)}</strong> (${m.record_count}条)</span>
                  ${m.has_existing_snapshot ? `<span class="ratings-tag-override">[覆盖修订]</span>` : `<span class="ratings-tag-new">[新增]</span>`}
                </label>
              `).join('')}
            </div>
          `;

          const samples = res.sample_entries || [];
          samplesWrap.innerHTML = `
            <div class="ratings-preview-subtitle ratings-preview-subtitle--spaced">数据样本预览（前 ${samples.length} 条）：</div>
            <table class="import-sample-table">
              <thead>
                <tr>
                  <th>名次</th>
                  <th>棋手姓名</th>
                  <th>段位</th>
                  <th>年龄</th>
                  <th>等级分 / 公示分</th>
                  <th>名次变动</th>
                  <th>分值变动</th>
                </tr>
              </thead>
              <tbody>
                ${samples.map(s => `
                  <tr>
                    <td><strong>${s.rank}</strong></td>
                    <td>${esc(s.player_clean)}</td>
                    <td>${esc(root.GoViewerModel.formatRank(s.dan, true) || '-')}</td>
                    <td>${s.age || '-'}</td>
                    <td class="ratings-cell-accent">${s.public_rating !== null ? s.public_rating.toFixed(1) : (s.rating || '-')}</td>
                    <td>${esc(s.rank_change || '-')}</td>
                    <td>${esc(s.rating_change || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `;

          btnCommit.disabled = false;
          noticeWrap.innerHTML = `<div class="ratings-info-banner"><span class="info-icon">${chartIcon('check')}</span><span>文件预检解析完成，请核对上方月份与样本无误后，点击“确认并导入入库”。</span></div>`;
        } catch (err) {
          if (isCurrent()) noticeWrap.innerHTML = `<div class="ratings-error">解析失败：${esc(err.message)}</div>`;
        } finally {
          if (isCurrent()) {
            btnPreview.disabled = false;
            btnPreview.innerHTML = `${chartIcon('search')} 预检解析文件`;
          }
        }
      };

      btnCommit.onclick = async () => {
        if (!preview || importing) return;
        const selectedPreview = preview;

        const checkedBoxes = [...previewSection.querySelectorAll('.chk-import-month:checked')];
        if (checkedBoxes.length === 0) {
          const msg = '请至少勾选一个要导入的月份！';
          noticeWrap.innerHTML = `<div class="ratings-error">${msg}</div>`;
          setRatingsStatus(msg, true);
          return;
        }
        const selectedMonths = checkedBoxes.map(cb => parseInt(cb.value, 10));

        const accepted = await confirmRatingsAction(
          `将所选 ${selectedMonths.length} 期等级分写入数据库？预检共识别 ${selectedPreview.total} 条记录。`,
          '确认导入'
        );
        if (!accepted || !isActive() || preview !== selectedPreview || importing) return;

        importing = true;
        const sourceControls = [fileInput, txtServerPath, systemSelect, document.getElementById('btnChooseImportFile'), btnPreview];
        sourceControls.forEach(control => { control.disabled = true; });
        btnCommit.disabled = true;
        btnCommit.textContent = '正在导入…';
        noticeWrap.innerHTML = '<div class="ratings-loading">正在写入等级分快照…</div>';

        try {
          const {system, file, serverPath} = selectedPreview;
          const payload = {
            system,
            ...await importSource(file, serverPath),
            selected_months: selectedMonths,
            dry_run: false
          };

          const res = await apiPost('/api/ratings/import/commit', payload);
          if (!isActive()) return;

          resultSection.style.display = 'block';
          resultSection.innerHTML = `
            <div class="ratings-card-header ratings-card-header--success">
              ${chartIcon('check', 16)} 等级分数据导入成功！
            </div>
            <div class="ratings-card-body">
              <div class="ratings-result-summary">
                <div><strong>批次编号：</strong><code>${esc(res.batch_id)}</code></div>
                <div><strong>成功入库：</strong>${res.entries_inserted} 条等级分记录，创建/更新 ${res.snapshots_created} 个月度快照。</div>
                <div><strong>候选棋手扫描：</strong>发现并录入 ${res.candidate_summary?.new_candidates || 0} 个新候选棋手，冲突 ${res.candidate_summary?.conflicts || 0} 个。</div>
                <div class="ratings-result-backup">已自动创建一致性备份快照：<code>${esc(res.backup_path)}</code></div>
              </div>
              <div class="ratings-result-actions">
                <button class="btn btn-sm btn-gold" id="btnGoToRankingAfterImport">${chartIcon('table')} 前往月度榜单查看</button>
                <button class="btn btn-sm" id="btnGoToCandidatesAfterImport">${chartIcon('users')} 前往候选治理</button>
                <button class="btn btn-sm" id="btnUndoCurrentImportBatch" data-batch="${esc(res.batch_id)}">${chartIcon('undo')} 撤销此批次</button>
              </div>
            </div>
          `;

          noticeWrap.innerHTML = '';
          previewSection.style.display = 'none';

          document.getElementById('btnGoToRankingAfterImport').onclick = () => switchTab('ranking');
          document.getElementById('btnGoToCandidatesAfterImport').onclick = () => switchTab('candidates');
          document.getElementById('btnUndoCurrentImportBatch').onclick = async (e) => {
            const bId = e.currentTarget.dataset.batch;
            if (!(await confirmRatingsAction(`撤销刚刚导入的批次「${bId}」？`, '撤销批次', true))) return;
            try {
              await apiPost('/api/ratings/undo', { batch_id: bId });
              await renderImportView();
              setRatingsStatus('撤销成功！已恢复导入前的状态。', false);
            } catch (err) {
              setRatingsStatus('撤销失败: ' + err.message, true);
            }
          };
        } catch (err) {
          noticeWrap.innerHTML = `<div class="ratings-error">导入失败：${esc(err.message)}</div>`;
          btnCommit.disabled = false;
          btnCommit.innerHTML = `${chartIcon('zap')} 确认并导入入库`;
        } finally {
          importing = false;
          sourceControls.forEach(control => { control.disabled = false; });
        }
      };

      const refreshExportMonths = async () => {
        const system = document.getElementById('selExportSystem');
        const sys = system.value;
        const ms = await loadMonths(sys);
        if (!isActive() || sys !== system.value) return;
        const sel = document.getElementById('selExportMonth');
        if (ms.length > 0) {
          sel.innerHTML = ms.slice().reverse().map(m => `
            <option value="${m.month_key}">${esc(m.month_str)} (${m.summary?.valid_entries || m.summary?.total_entries || 0}人)</option>
          `).join('');
        } else {
          sel.innerHTML = '<option value="">无月份记录</option>';
        }
      };

      document.getElementById('selExportSystem').onchange = refreshExportMonths;
      await refreshExportMonths();
      if (!isActive()) return;

      document.getElementById('btnRunMonthExport').onclick = () => {
        const sys = document.getElementById('selExportSystem').value;
        const m = document.getElementById('selExportMonth').value;
        if (sys && m) {
          window.open(`/api/ratings/export/month?system=${encodeURIComponent(sys)}&month=${encodeURIComponent(m)}`, '_blank');
        }
      };
    }

    async function renderCandidatesView() {
      const content = document.getElementById('ratingsContent');

      content.innerHTML = `
        <div class="ratings-toolbar">
          <div class="ratings-filter-group">
            <label>状态
              <select id="selCandidateStatus">
                <option value="">全部状态</option>
                <option value="pending" selected>待审核</option>
                <option value="conflict">有冲突</option>
                <option value="approved">已绑定</option>
                <option value="ignored">已忽略</option>
              </select>
            </label>
            <label class="ratings-search-label">搜索
              <input type="search" id="txtCandidateSearch" placeholder="搜索姓名或棋手 ID" autocomplete="off">
            </label>
            <button class="btn btn-sm btn-gold" id="btnAutoBindCandidates" type="button" title="一键将可信度较高的候选全部完成绑定">
              ${chartIcon('zap')} 一键绑定高可信度
            </button>
          </div>
          <div class="ratings-stats-badge" id="candidatesSummary"></div>
        </div>
        <div class="ratings-table-container" id="candidatesTableWrap">
          <div class="ratings-loading">正在读取候选队列…</div>
        </div>
        <div class="ratings-pager" id="candidatesPager"></div>
        <dialog class="confirm-dialog ratings-candidate-picker" id="ratingsCandidatePicker" aria-labelledby="ratingsCandidateTitle">
          <form method="dialog">
            <div class="modal-header"><h3 id="ratingsCandidateTitle"></h3></div>
            <div class="modal-body">
              <div class="ratings-player-search">
                <label for="ratingsCandidateSearch">搜索棋手</label>
                <input type="search" class="ratings-input" id="ratingsCandidateSearch" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="ratingsCandidateOptions" aria-expanded="false" autofocus>
                <div id="ratingsCandidateOptions" class="ratings-player-options" role="listbox" aria-label="棋手搜索结果" hidden></div>
              </div>
              <p id="ratingsCandidateSelection" role="status"></p>
            </div>
            <div class="editor-footer">
              <button class="btn" value="cancel" type="submit">取消</button>
              <button class="btn btn-gold" value="confirm" type="submit" disabled>确认绑定</button>
            </div>
          </form>
        </dialog>
      `;

      const btnAutoBind = document.getElementById('btnAutoBindCandidates');
      if (btnAutoBind) {
        btnAutoBind.onclick = async () => {
          if (!(await confirmRatingsAction('确定要一键绑定全部高可信度的候选棋手吗？（将自动绑定唯一确定匹配档案，排除冲突与有歧义异人）'))) {
            return;
          }
          btnAutoBind.disabled = true;
          btnAutoBind.textContent = '正在自动绑定…';
          try {
            const res = await apiPost('/api/ratings/candidates/auto-bind', {});
            setRatingsStatus(`绑定完成：成功绑定 ${res.approved_count} 项，冲突标记 ${res.conflict_updated_count} 项，未匹配跳过 ${res.skipped_unmatched_count} 项。`, false);
            await fetchAndDisplayCandidates();
          } catch (err) {
            setRatingsStatus('自动绑定失败: ' + err.message, true);
          } finally {
            btnAutoBind.disabled = false;
            btnAutoBind.innerHTML = `${chartIcon('zap')} 一键绑定高可信度`;
          }
        };
      }

      document.getElementById('selCandidateStatus').onchange = () => {
        setCandidatePage(1);
        fetchAndDisplayCandidates();
      };

      let searchTimeout = null;
      const version = getViewVersion();
      document.getElementById('txtCandidateSearch').oninput = () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
          if (version !== getViewVersion()) return;
          setCandidatePage(1);
          fetchAndDisplayCandidates();
        }, 300);
      };

      await fetchAndDisplayCandidates();
    }

    let candidateRequest = 0;
    async function fetchAndDisplayCandidates() {
      const tableWrap = document.getElementById('candidatesTableWrap');
      const summaryBadge = document.getElementById('candidatesSummary');
      const pager = document.getElementById('candidatesPager');
      if (!tableWrap) return;
      const request = ++candidateRequest;

      const candidatePage = getCandidatePage();
      const candidateLimit = getCandidateLimit();
      const statusVal = document.getElementById('selCandidateStatus')?.value || '';
      const searchVal = document.getElementById('txtCandidateSearch')?.value.trim() || '';

      tableWrap.innerHTML = '<div class="ratings-loading">正在读取候选列表…</div>';

      try {
        let url = `/api/ratings/candidates?limit=${candidateLimit}&offset=${(candidatePage - 1) * candidateLimit}`;
        if (statusVal) url += `&status=${encodeURIComponent(statusVal)}`;
        if (searchVal) url += `&search=${encodeURIComponent(searchVal)}`;

        const data = await apiGet(url);
        if (request !== candidateRequest || !tableWrap.isConnected) return;
        const page = window.GoViewerUI.pager.state({
          page: candidatePage, pageSize: candidateLimit, total: data.total,
        }).page;
        if (page !== candidatePage) {
          setCandidatePage(page);
          return fetchAndDisplayCandidates();
        }

        if (summaryBadge) {
          summaryBadge.innerHTML = `候选总数：<strong>${data.total}</strong> 项`;
        }

        if (!data.candidates || data.candidates.length === 0) {
          tableWrap.innerHTML = '<div class="ratings-empty">未找到匹配的候选记录。</div>';
          pager.innerHTML = '';
          return;
        }

        const rowsHtml = data.candidates.map(c => {
          const systemsStr = (c.systems || []).map(s => {
            if (s === 'china') return '中国';
            if (s === 'korea') return '韩国';
            if (s === 'goratings') return 'GoRatings';
            return s;
          }).join(' / ');

          let actionHtml = '';
          if (c.status === 'pending' && c.suggested_player_id) {
            actionHtml = `
              <button class="btn btn-sm btn-gold btn-approve-candidate" data-name="${esc(c.player_clean)}" data-target="${esc(c.suggested_player_id)}">
                确认绑定为 [${esc(c.suggested_player_id)}]
              </button>
              <button class="btn btn-sm btn-ignore-candidate" data-name="${esc(c.player_clean)}">忽略</button>
            `;
          } else if (c.status === 'approved') {
            actionHtml = `
              <span class="badge-approved">已绑定: ${esc(c.linked_player_id || c.suggested_player_id)}</span>
              <button class="btn btn-sm btn-reset-candidate" data-name="${esc(c.player_clean)}">解除绑定</button>
            `;
          } else if (c.status === 'conflict') {
            const ids = c.conflict_ids || [];
            actionHtml = `
              <div class="candidate-conflict-group">
                ${ids.length ? `<details class="candidate-conflict-details" data-expand-entry>
                  <summary>查看 ${ids.length} 个冲突档案</summary>
                  ${c.notes ? `<p>${esc(c.notes)}</p>` : ''}
                  <ul>${ids.map(id => `<li data-profile-id="${esc(id)}"><a href="${esc(buildPlayerProfileHref(id))}" target="_blank" rel="noopener">${esc(id)}</a><small></small></li>`).join('')}</ul>
                </details>` : ''}
                <button class="btn btn-sm btn-specify-candidate" data-name="${esc(c.player_clean)}">搜索档案</button>
              </div>
            `;
          } else if (c.status === 'ignored') {
            actionHtml = `
              <span class="badge-ignored">已忽略</span>
              <button class="btn btn-sm btn-reset-candidate" data-name="${esc(c.player_clean)}">恢复待审核</button>
            `;
          } else {
            actionHtml = `
              <button class="btn btn-sm btn-specify-candidate" data-name="${esc(c.player_clean)}">搜索档案</button>
              <button class="btn btn-sm btn-ignore-candidate" data-name="${esc(c.player_clean)}">忽略</button>
            `;
          }

          return `
            <tr>
              <td class="cell-player">
                <strong>${esc(c.player_clean)}</strong>${playerProfileLinkHtml(c.linked_player_id, c.player_clean)}
              </td>
              <td>${esc(systemsStr)}</td>
              <td>${c.record_count} 条</td>
              <td>${c.first_month_key} ~ ${c.last_month_key}</td>
              <td><span class="badge-status badge-status-${esc(c.status)}">${esc(({pending: '待审核', conflict: '有冲突', approved: '已绑定', ignored: '已忽略'})[c.status] || c.status)}</span></td>
              <td class="cell-candidate-actions">${actionHtml}</td>
            </tr>
          `;
        }).join('');

        tableWrap.innerHTML = `
          <table class="ratings-data-table data-table">
            <thead>
              <tr>
                <th>榜单姓名</th>
                <th>涵盖体系</th>
                <th>收录条数</th>
                <th>首末月份</th>
                <th>状态</th>
                <th>治理操作</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        `;

        tableWrap.querySelectorAll('.candidate-conflict-details').forEach(details => {
          details.addEventListener('toggle', async () => {
            if (!details.open || details.dataset.loaded) return;
            details.dataset.loaded = 'true';
            const items = [...details.querySelectorAll('[data-profile-id]')];
            await Promise.all(items.map(async item => {
              const id = item.dataset.profileId;
              const [profile, summary] = await Promise.allSettled([
                apiGet(`/api/page-data/player-profile?id=${encodeURIComponent(id)}`),
                window.GoStatsDataClient.playerSummary(id)
              ]);
              if (!item.isConnected) return;
              const player = profile.value?.player;
              if (player?.name_zh) item.querySelector('a').textContent = player.name_zh;
              const nationality = player?.nationality;
              const count = summary.value?.overall?.total;
              item.querySelector('small').textContent = [
                nationality && (window.GoViewerFlags.info(nationality).name || nationality),
                Number.isInteger(count) ? `${count} 局` : '',
                player?.name_zh ? id : ''
              ].filter(Boolean).join(' · ');
            }));
          });
        });

        tableWrap.querySelectorAll('.btn-approve-candidate').forEach(btn => {
          btn.onclick = async () => {
            try {
              await apiPost('/api/ratings/candidate/review', {
                player_clean: btn.dataset.name,
                action: 'approve',
                target_player_id: btn.dataset.target
              });
              await fetchAndDisplayCandidates();
            } catch (err) {
              setRatingsStatus('操作失败: ' + err.message, true);
            }
          };
        });

        tableWrap.querySelectorAll('.btn-ignore-candidate').forEach(btn => {
          btn.onclick = async () => {
            try {
              await apiPost('/api/ratings/candidate/review', {
                player_clean: btn.dataset.name,
                action: 'ignore'
              });
              await fetchAndDisplayCandidates();
            } catch (err) {
              setRatingsStatus('操作失败: ' + err.message, true);
            }
          };
        });

        tableWrap.querySelectorAll('.btn-reset-candidate').forEach(btn => {
          btn.onclick = async () => {
            try {
              await apiPost('/api/ratings/candidate/review', {
                player_clean: btn.dataset.name,
                action: 'reset'
              });
              await fetchAndDisplayCandidates();
            } catch (err) {
              setRatingsStatus('操作失败: ' + err.message, true);
            }
          };
        });

        tableWrap.querySelectorAll('.btn-specify-candidate').forEach(btn => {
          btn.onclick = async () => {
            const target = await selectCandidatePlayer(btn.dataset.name);
            if (!target || !tableWrap.isConnected) return;
            btn.disabled = true;
            try {
              await apiPost('/api/ratings/candidate/review', {
                player_clean: btn.dataset.name,
                action: 'approve',
                target_player_id: target.id
              });
              await fetchAndDisplayCandidates();
            } catch (err) {
              setRatingsStatus('绑定失败：' + err.message, true);
            } finally {
              btn.disabled = false;
            }
          };
        });

        window.GoViewerUI.pager.render(pager, {
          page, pageSize: candidateLimit, total: data.total,
          ids: {prev: 'btnCandPrev', next: 'btnCandNext'},
          classes: {button: 'btn btn-sm', info: 'pager-info'},
          labels: {info: (page, pages, total) => '第 ' + page + ' / ' + pages + ' 页 (共 ' + total + ' 项)'},
          onPageChange(page) { setCandidatePage(page); fetchAndDisplayCandidates(); },
        });
      } catch (err) {
        if (request !== candidateRequest || !tableWrap.isConnected) return;
        tableWrap.innerHTML = `<div class="ratings-error">读取失败：${esc(err.message)}</div>`;
      }
    }

    function selectCandidatePlayer(name) {
      const dialog = document.getElementById('ratingsCandidatePicker');
      const input = document.getElementById('ratingsCandidateSearch');
      const list = document.getElementById('ratingsCandidateOptions');
      const selection = document.getElementById('ratingsCandidateSelection');
      const confirmButton = dialog.querySelector('[value="confirm"]');
      const controller = new AbortController();
      let selected = null;
      document.getElementById('ratingsCandidateTitle').textContent = `为「${name}」绑定棋手档案`;
      input.value = '';
      selection.textContent = '';
      confirmButton.disabled = true;
      dialog.returnValue = '';

      const suggestions = bindPlayerSuggestions(input, list, () => input.value.trim(), searchPlayerDirectory, item => {
        selected = item;
        selection.textContent = [item.label, item.detail, item.id].filter(Boolean).join(' · ');
        confirmButton.disabled = false;
        suggestions.hide();
        confirmButton.focus();
      }, controller.signal);
      input.addEventListener('input', () => {
        selected = null;
        selection.textContent = '';
        confirmButton.disabled = true;
      }, {signal: controller.signal});
      dialog.querySelector('form').addEventListener('submit', event => {
        if (event.submitter?.value !== 'cancel' && (event.submitter !== confirmButton || !selected)) event.preventDefault();
      }, {signal: controller.signal});
      return new Promise(resolve => {
        dialog.addEventListener('close', () => {
          controller.abort();
          resolve(dialog.returnValue === 'confirm' ? selected : null);
        }, {once: true});
        dialog.showModal();
      });
    }

    async function renderBatchesView() {
      const content = document.getElementById('ratingsContent');
      const version = getViewVersion();
      content.innerHTML = '<div class="ratings-loading">正在读取导入批次…</div>';

      try {
        const data = await apiGet('/api/ratings/batches');
        if (version !== getViewVersion()) return;
        const batches = data.batches || [];

        if (batches.length === 0) {
          content.innerHTML = '<div class="ratings-empty">暂无导入批次记录。</div>';
          return;
        }

        const rowsHtml = batches.map(b => `
          <tr>
            <td><code>${esc(b.id)}</code></td>
            <td>${esc(b.source_file_name)}</td>
            <td>${b.entries_count} 条</td>
            <td>${b.snapshots_count} 个</td>
            <td>${esc(b.created_at ? b.created_at.slice(0, 19).replace('T', ' ') : '-')}</td>
            <td><span class="badge-undo-${esc(b.undo_status)}">${b.undo_status === 'undone' ? '已撤销' : '有效'}</span></td>
            <td>
              ${b.undo_status !== 'undone' ? `
                <button class="btn btn-sm btn-undo-batch" data-batch="${esc(b.id)}">撤销此批次</button>
              ` : `<span class="ratings-muted">-</span>`}
            </td>
          </tr>
        `).join('');

        content.innerHTML = `
          <div class="ratings-table-container">
            <table class="ratings-data-table data-table">
              <thead>
                <tr>
                  <th>批次 ID</th>
                  <th>来源文件</th>
                  <th>条目数</th>
                  <th>快照数</th>
                  <th>导入时间</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;

        content.querySelectorAll('.btn-undo-batch').forEach(btn => {
          btn.onclick = async () => {
            if (!(await confirmRatingsAction(`撤销批次「${btn.dataset.batch}」并停用该批次的等级分快照？`, '撤销批次', true))) return;
            try {
              await apiPost('/api/ratings/undo', { batch_id: btn.dataset.batch });
              await renderBatchesView();
              setRatingsStatus('撤销批次成功！', false);
            } catch (err) {
              setRatingsStatus('撤销失败: ' + err.message, true);
            }
          };
        });
      } catch (err) {
        content.innerHTML = `<div class="ratings-error">读取批次失败：${esc(err.message)}</div>`;
      }
    }

    async function initStandaloneEditSupport(wantEdit = false, getCurrentTab) {
      const toggleBtn = document.getElementById('ratingsEditToggle');
      if (!toggleBtn) return;

      let editToken = '';
      const ensureToken = async () => {
        if (editToken) return true;
        try {
          const resp = await fetch('/api/editor?lightweight=1', { headers: { 'Accept': 'application/json' } });
          if (!resp.ok) return false;
          const meta = await resp.json();
          if (!meta?.token) return false;
          editToken = String(meta.token);
        } catch (_) {
          return false;
        }
        if (!root.GoViewerEditor) {
          root.GoViewerEditor = {
            enabled: () => document.body.classList.contains('edit-mode'),
            metadata: () => ({ token: editToken }),
            notify: () => {}
          };
        }
        return true;
      };

      const syncEditUi = (active) => {
        document.body.classList.toggle('edit-mode', active);
        toggleBtn.classList.toggle('is-active', active);
        toggleBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        toggleBtn.textContent = active ? '退出编辑' : '编辑模式';
      };

      toggleBtn.hidden = false;
      syncEditUi(Boolean(wantEdit && await ensureToken()));

      toggleBtn.addEventListener('click', async () => {
        const nextActive = !document.body.classList.contains('edit-mode');
        if (nextActive) {
          toggleBtn.disabled = true;
          const ready = await ensureToken();
          toggleBtn.disabled = false;
          if (!ready) {
            setRatingsStatus('暂时无法开启编辑模式，请稍后重试。', true);
            return;
          }
        }
        syncEditUi(nextActive);
        if (!nextActive && ['import', 'candidates', 'batches'].includes(getCurrentTab())) {
          await switchTab('ranking');
        } else {
          renderTabs();
          syncWorkspaceUrlState();
        }
      });
    }

    function snapshotNoteHtml(snap) {
      return snap && snap.integrity_notes
        ? ` · <span class="badge-warn">${esc(snap.integrity_notes)}</span>`
        : '';
    }

    function trendSourceHeaderHtml() {
      return '<th>来源定位</th>';
    }

    function trendSourceCellHtml(row) {
      return `<td class="cell-source">${esc((row && row.source_locator) || '-')}</td>`;
    }

    return {
      renderImportView,
      renderCandidatesView,
      renderBatchesView,
      initStandaloneEditSupport,
      snapshotNoteHtml,
      trendSourceHeaderHtml,
      trendSourceCellHtml,
    };
  }

  root.GoViewerRatingsAdmin = { create };
})(window);
