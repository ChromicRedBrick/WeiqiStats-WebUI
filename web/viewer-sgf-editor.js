/* SGF 棋谱导入、替换与解除关联模块（仅本地编辑模式加载）。 */
(function (root) {
  'use strict';

  function create(ctx) {
    const {
      M, E, panel, api, token, canEdit, setMessage, load, updateTabLabel,
      getMatchId, getData, getGames, renderShell, statusLabel,
    } = ctx;

    let preview = null;
    let pendingFile = null;
    let previewEncoding = '';
    let importing = false;
    let showUnlink = false;

    function fileToBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || ''), comma = result.indexOf(',');
          if (comma < 0) reject(new Error('无法读取文件。')); else resolve(result.slice(comma + 1));
        };
        reader.onerror = () => reject(new Error('无法读取文件。'));
        reader.readAsDataURL(file);
      });
    }

    function resetState() {
      preview = null;
      pendingFile = null;
      previewEncoding = '';
      showUnlink = false;
    }

    function clearPreview() {
      preview = null;
      pendingFile = null;
      previewEncoding = '';
      if (!getData()?.sgf) { renderShell(); return; }
      const area = panel.querySelector('#sgfImportArea');
      if (area) area.replaceChildren();
      setMessage('');
    }

    function patchLocalSgf(id, summary) {
      const store = root.ALL_TOURNAMENTS_DATA || {};
      const currentId = root.GoViewerNavigate?.currentEdition?.() || '';
      const editions = currentId && store[currentId] ? [store[currentId]] : [];
      for (const [editionId, edition] of Object.entries(store)) {
        if (editionId !== currentId) editions.push(edition);
      }
      const games = getGames();
      for (const edition of editions) {
        for (const round of edition.rounds || []) {
          const match = (round.matches || []).find(item => item.id === id);
          if (!match) continue;
          if (summary?.present) match.sgf = summary; else delete match.sgf;
          const localGame = games.find(item => item.id === id);
          if (localGame) { if (summary?.present) localGame.sgf = summary; else delete localGame.sgf; }
          return;
        }
      }
    }

    function renderSyncRetry() {
      const area = panel.querySelector('#sgfImportArea');
      if (!area || area.querySelector('[data-sgf-sync]')) return;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn'; button.dataset.sgfSync = '1'; button.textContent = '重试页面同步';
      button.addEventListener('click', async () => {
        button.disabled = true; button.textContent = '正在重新同步…';
        try {
          const response = await fetch('/api/sync', {method: 'POST', cache: 'no-store',
            headers: {'X-Editor-Token': token(), 'X-Viewer-Compact': 'players-v1'}});
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error || '页面同步失败。');
          button.remove(); setMessage('页面资料已重新同步；棋谱原文与关联没有重复写入。', 'ok');
        } catch (error) {
          button.disabled = false;
          button.textContent = '重试页面同步';
          setMessage('页面同步失败：' + error.message, 'error');
        }
      });
      area.append(button);
    }

    async function prepareFile(file, encoding = '') {
      if (!file) return;
      if (file.size > 2_000_000) { setMessage('SGF 文件大小不能超过 2 MB。', 'error'); return; }
      if (!canEdit()) { setMessage('请先开启编辑模式。', 'error'); return; }
      const matchId = getMatchId();
      pendingFile = {name: file.name, file, base64: await fileToBase64(file)};
      previewEncoding = encoding;
      setMessage('正在解析 SGF 并读取数据库对局…');
      try {
        preview = await api('/api/sgf/preview', {
          match_id: matchId, filename: file.name, content_base64: pendingFile.base64,
          encoding: encoding || undefined,
        });
        setMessage('');
        panel.querySelector('.sgf-empty')?.setAttribute('hidden', '');
        renderPreview();
      } catch (error) {
        preview = null;
        panel.querySelector('.sgf-empty')?.setAttribute('hidden', '');
        const candidates = error.data?.candidates || [];
        panel.querySelector('#sgfImportArea').innerHTML = `<section class="sgf-preview">
          <h4>无法解析或预览</h4><p class="sgf-error-text">${E(error.message)}</p>
          ${candidates.length ? `<label class="sgf-note-label">手动选择编码<select id="sgfEncodingRetry">${candidates.map(item => `<option value="${E(item)}">${E(item)}</option>`).join('')}</select></label>
            <button class="btn" type="button" id="sgfRetryEncoding">按所选编码重新预览</button>` : ''}
          <button class="btn" type="button" id="sgfCancelPreview">取消</button></section>`;
        panel.querySelector('#sgfCancelPreview')?.addEventListener('click', clearPreview);
        panel.querySelector('#sgfRetryEncoding')?.addEventListener('click', () => {
          const value = panel.querySelector('#sgfEncodingRetry')?.value;
          if (value) prepareFile(file, value);
        });
      }
    }

    function renderPreview() {
      if (!preview) return;
      const matchId = getMatchId();
      const area = panel.querySelector('#sgfImportArea');
      const comparison = preview.comparison || {comparisons: [], mismatches: []};
      const warnings = preview.sgf?.warnings || [];
      const encoding = preview.sgf?.encoding || {};
      const candidates = encoding.candidates || [];
      const existing = preview.existing;
      const relationship = preview.relationship || {kind: 'new', message: ''};
      const sameGame = preview.same_game || {versions: [], linked_other: []};
      const prefixes = preview.prefix || [];
      const blocked = !preview.can_write;
      const fileReuse = relationship.kind === 'file_reuse';
      const heading = fileReuse ? '无需导入' : preview.action === 'version' ? '确认后保存为新版本并设为当前'
        : preview.action === 'replace' ? '确认后将替换当前棋谱' : '确认后将新增棋谱关联';
      const actionText = fileReuse ? '已有相同文件，无需导入'
        : preview.action === 'version' ? '保存为新版本并设为当前'
        : preview.action === 'replace' ? '确认替换并关联' : '确认导入并关联';
      const matchLine = item => `${item.short_name}${M.editionLabel(item)} · ${item.round_name} · ${item.black || '待定'} / ${item.white || '待定'}`;
      const otherMatches = relationship.linked_other || [];
      const versionLines = (sameGame.versions || []).map(item =>
        `<li>${E(item.filename)} · ${E(item.main_line_moves)}手 · ${item.is_current ? '当前' : '历史版本'}${item.linked_other?.length ? ` · 另关联：${item.linked_other.map(matchLine).join('；')}` : ''}</li>`).join('');
      const prefixLines = prefixes.map(item => `<li>${E(item.filename)} · ${E(item.main_line_moves)}手 · ${item.relation === 'prefix_left' ? '本文件是它的前缀' : '它是本文件的前缀'}</li>`).join('');
      area.innerHTML = `<section class="sgf-preview">
        <div class="sgf-preview-head"><h4>关联预览</h4><span>${E(heading)}</span></div>
        <p class="sgf-target"><strong>目标：</strong>${E(preview.match.label)}<br><strong>SGF：</strong>${E(preview.sgf.filename)} · ${E(preview.sgf.board_size)}路 · 主线 ${E(preview.sgf.stats.main_line_moves)} 手 · 编码 ${E(encoding.value)}（${E(encoding.source)}）</p>
        ${existing ? `<p class="sgf-footnote">当前棋谱：${E(existing.filename)}（${E(existing.main_line_moves)}手）。${preview.action === 'version' ? '旧版本原文仍保留，可在版本选择中切换浏览。' : '替换后旧原文仍保留，可通过修改历史撤销。'}</p>` : ''}
        <div class="sgf-dedup ${E(relationship.kind || 'new')}">
          <strong>去重判断</strong><p>${E(relationship.message || '')}</p>
          ${otherMatches.length ? `<div class="sgf-dedup-other"><b>该棋谱已关联其他对局</b><ul>${otherMatches.map(item => `<li>${E(matchLine(item))}</li>`).join('')}</ul><p>系统不会自动迁移或删除原关联；请确认本次归属。</p></div>` : ''}
          ${versionLines ? `<div class="sgf-version-list"><b>同局已有版本</b><ul>${versionLines}</ul></div>` : ''}
          ${prefixLines ? `<div class="sgf-version-list"><b>疑似同局的不完整版本</b><ul>${prefixLines}</ul></div>` : ''}
        </div>
        <div class="sgf-compare" role="table" aria-label="SGF与数据库资料比较">
          ${comparison.comparisons.map(item => `<div class="sgf-compare-row ${item.status}" role="row"><span>${E(item.label)}</span><span>SGF：${E(item.sgf)}</span><span>数据库：${E(item.database)}</span><strong>${E(statusLabel(item.status))}</strong></div>`).join('')}
        </div>
        ${comparison.mismatches.length ? `<div class="sgf-mismatch"><strong>需要核对的不一致</strong><ul>${comparison.mismatches.map(item => `<li>${E(item.message)}</li>`).join('')}</ul><p>不会自动覆盖数据库姓名、黑白、日期或赛果。确认关联只保存棋谱原文与关联。</p></div>` : '<p class="sgf-ok">未发现姓名、日期或赛果的明确不一致。</p>'}
        ${warnings.length ? `<details class="sgf-preview-warnings" open><summary>解析警告 ${warnings.length} 条</summary><ul>${warnings.map(item => `<li>${E(item.message)}</li>`).join('')}</ul></details>` : ''}
        ${candidates.length && !encoding.confident ? `<label class="sgf-note-label">当前编码不确定，可手动选择后重新预览<select id="sgfEncodingChoice">${candidates.map(item => `<option value="${E(item)}" ${item === encoding.value ? 'selected' : ''}>${E(item)}</option>`).join('')}</select></label><button class="btn" type="button" id="sgfRepreview">按所选编码重新预览</button>` : ''}
        <label class="sgf-note-label">关联说明${preview.requires_note ? '（存在不一致、同局版本或疑似重复，必填）' : '（可选）'}<textarea id="sgfImportNote" rows="3" maxlength="2000" placeholder="例如：SGF 中姓名使用棋手原文，已按别名核对。"></textarea></label>
        ${preview.requires_confirmation ? `<label class="sgf-confirm"><input id="sgfConfirmWarnings" type="checkbox"> 我已查看上述警告、同局版本或其他关联，仍确认按当前操作保存；不自动修改比赛资料。</label>` : ''}
        ${blocked ? `<p class="sgf-protected">${preview.protected?.locked ? '本局按用户指定保留，不能写入棋谱关联。' : fileReuse ? '相同文件已关联本局，可直接复用，不新增版本。' : '本局已有关联或当前状态不允许再次导入。'}</p>` : ''}
        <div class="sgf-preview-actions"><button class="btn btn-gold" type="button" id="sgfConfirmImport" ${blocked ? 'disabled' : ''}>${E(actionText)}</button><button class="btn" type="button" id="sgfCancelPreview">取消</button></div>
        <p class="sgf-message" id="sgfPreviewMessage" role="status" aria-live="polite"></p>
      </section>`;
      const rePreview = () => {
        const choice = panel.querySelector('#sgfEncodingChoice')?.value;
        if (pendingFile?.file) prepareFile(pendingFile.file, choice || '');
      };
      panel.querySelector('#sgfRepreview')?.addEventListener('click', rePreview);
      panel.querySelector('#sgfCancelPreview')?.addEventListener('click', clearPreview);
      const confirm = panel.querySelector('#sgfConfirmImport');
      const checkbox = panel.querySelector('#sgfConfirmWarnings');
      const note = panel.querySelector('#sgfImportNote');
      const guard = () => {
        const problem = preview.requires_confirmation && !checkbox?.checked ? '请勾选确认已核对警告或差异。'
          : preview.requires_note && !note?.value.trim() ? '存在不一致或疑似重复，请填写关联说明。' : '';
        if (confirm) confirm.disabled = blocked || !!problem;
        panel.querySelector('#sgfPreviewMessage').textContent = problem;
        return !problem;
      };
      checkbox?.addEventListener('change', guard); note?.addEventListener('input', guard); guard();
      confirm?.addEventListener('click', async () => {
        if (!guard() || importing) return;
        importing = true; confirm.disabled = true;
        panel.querySelector('#sgfPreviewMessage').textContent = '正在写入原文、解析结果与关联…';
        try {
          const response = await api('/api/sgf/import', {
            match_id: matchId, action: preview.action, expected_revision: preview.link_revision,
            filename: pendingFile.name, content_base64: pendingFile.base64,
            encoding: previewEncoding || undefined, note: note.value,
            confirm_warnings: !!checkbox?.checked,
          });
          importing = false;
          preview = null; pendingFile = null;
          patchLocalSgf(matchId, response.sgf);
          const msg = response.message || '棋谱已保存。';
          await load(matchId); updateTabLabel();
          if (response.refresh_pending) renderSyncRetry();
          setMessage(msg, response.refresh_pending ? 'error' : 'ok');
        } catch (error) {
          importing = false; confirm.disabled = false;
          panel.querySelector('#sgfPreviewMessage').textContent = error.message;
          if (error.data?.preview) preview = error.data.preview;
        }
      });
    }

    function renderUnlink() {
      if (!showUnlink) return;
      const matchId = getMatchId();
      const data = getData();
      const area = panel.querySelector('#sgfImportArea');
      area.innerHTML = `<section class="sgf-preview"><h4>解除当前棋谱关联</h4>
        <p>解除后本局显示“暂无棋谱”，棋谱原文与关联版本仍保留；可通过修改历史撤销。不会删除原文。</p>
        <label class="sgf-note-label">解除说明（可选）<textarea id="sgfUnlinkNote" rows="2" maxlength="2000"></textarea></label>
        <div class="sgf-preview-actions"><button class="btn btn-danger" type="button" id="sgfConfirmUnlink">确认解除关联</button><button class="btn" type="button" id="sgfCancelUnlink">取消</button></div>
        <p class="sgf-message" id="sgfUnlinkMessage" role="status" aria-live="polite"></p></section>`;
      panel.querySelector('#sgfCancelUnlink').addEventListener('click', () => { showUnlink = false; area.replaceChildren(); });
      panel.querySelector('#sgfConfirmUnlink').addEventListener('click', async event => {
        event.target.disabled = true; panel.querySelector('#sgfUnlinkMessage').textContent = '正在解除关联…';
        try {
          const response = await api('/api/sgf/unlink', {match_id: matchId,
            expected_revision: data.link_revision, note: panel.querySelector('#sgfUnlinkNote').value});
          showUnlink = false; patchLocalSgf(matchId, response.sgf);
          const msg = response.message;
          await load(matchId); updateTabLabel();
          if (response.refresh_pending) renderSyncRetry();
          setMessage(msg, response.refresh_pending ? 'error' : 'ok');
        } catch (error) {
          event.target.disabled = false;
          panel.querySelector('#sgfUnlinkMessage').textContent = error.message;
        }
      });
    }

    function bindPanelActions() {
      panel.querySelectorAll('[data-sgf-import],[data-sgf-replace]').forEach(button => button.addEventListener('click', () => {
        panel.querySelector('#sgfFileInput')?.click();
      }));
      panel.querySelector('#sgfFileInput')?.addEventListener('change', event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) prepareFile(file);
      });
      panel.querySelector('[data-sgf-unlink]')?.addEventListener('click', () => {
        showUnlink = true;
        renderUnlink();
      });
    }

    function extraTechDetailsHtml(data) {
      const sgf = data?.sgf;
      if (!sgf) return '';
      const encoding = sgf.encoding || {};
      const warningCount = (sgf.warnings || []).length;
      const comparison = data.comparison;
      const warnings = sgf.warnings || [];
      const unsupported = sgf.unsupported_properties || [];

      return `
        <div class="sgf-tech-group">
          <h5>文件与解析信息</h5>
          <dl class="sgf-meta-grid">
            <div><dt>原始文件名</dt><dd>${E(sgf.filename || '—')}</dd></div>
            <div><dt>文件大小</dt><dd>${E(sgf.byte_size || 0)} 字节</dd></div>
            <div><dt>编码及判定</dt><dd>${E(encoding.value || '—')}（${E(encoding.source || '—')}）</dd></div>
            <div><dt>节点与分支</dt><dd>总节点 ${E(sgf.stats?.nodes || 0)} · 分支 ${E(sgf.stats?.branches || 0)}</dd></div>
            <div><dt>棋局指纹</dt><dd>${E((sgf.game_fingerprint_sha256 || '').slice(0, 16) || '未生成')}</dd></div>
            <div><dt>解析器</dt><dd>${E(sgf.parser?.name || '')} ${E(sgf.parser?.version || '')}</dd></div>
            <div><dt>解析状态</dt><dd>${E(sgf.parse_status === 'ok' ? '解析正常' : '有警告')}${warningCount ? ` · ${warningCount} 条` : ''}</dd></div>
          </dl>
        </div>

        ${sgf.note || sgf.source_note || data.previous ? `
        <div class="sgf-tech-group">
          <h5>来源与关联说明</h5>
          ${sgf.note ? `<p class="sgf-footnote">关联说明：${E(sgf.note)}</p>` : ''}
          ${sgf.source_note ? `<p class="sgf-footnote">导入说明：${E(sgf.source_note)}</p>` : ''}
          ${data.previous ? `<p class="sgf-footnote">当前没有关联；上一份“${E(data.previous.filename || '')}”仍保留，可在修改历史中撤销解除。</p>` : ''}
        </div>` : ''}

        ${comparison && comparison.comparisons?.length ? `
        <div class="sgf-tech-group">
          <h5>SGF 与数据库资料对照</h5>
          <div class="sgf-compare" role="table" aria-label="SGF与数据库资料比较">
            ${comparison.comparisons.map(item => `
              <div class="sgf-compare-row ${item.status}${item.field === 'result' ? ' sgf-result-comparison' : ''}" role="row">
                <span>${E(item.label)}</span>
                <span>SGF：${E(item.sgf)}</span>
                <span>数据库：${E(item.database)}</span>
                <strong>${E(statusLabel(item.status))}</strong>
              </div>`).join('')}
          </div>
          ${comparison.mismatches?.length ? `
            <div class="sgf-mismatch">
              <strong>差异说明</strong>
              <ul>${comparison.mismatches.map(item => `<li${item.field === 'result' ? ' class="sgf-result-value"' : ''}>${E(item.message)}</li>`).join('')}</ul>
              <p>不会自动覆盖数据库资料或原始 SGF。</p>
            </div>` : '<p class="sgf-ok">未发现姓名、日期或赛果的明确不一致。</p>'}
        </div>` : ''}

        ${warnings.length || unsupported.length ? `
        <div class="sgf-tech-group">
          <h5>解析提示</h5>
          <ul class="sgf-warnings">${warnings.map(item => `
            <li class="sgf-warning-${E(item.severity || 'warning')}">
              <span>${E(item.severity === 'error' ? '需注意' : item.severity === 'info' ? '说明' : '警告')}</span>${E(item.message)}
            </li>`).join('')}</ul>
          ${unsupported.length ? `<p class="sgf-footnote">暂未渲染的标记：${E(unsupported.join('、'))}。原文仍完整保留。</p>` : ''}
        </div>` : ''}`;
    }

    return {
      resetState,
      bindPanelActions,
      prepareFile,
      renderPreview,
      renderUnlink,
      clearPreview,
      extraTechDetailsHtml,
    };
  }

  root.GoViewerSgfEditor = { create };
})(window);
