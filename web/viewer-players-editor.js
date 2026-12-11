/* 人物档案本地编辑与新建弹窗（仅本地查看器加载）。 */
(function (root) {
  'use strict';

  function create(ctx) {
    const {
      els, state, applyFiltersAndRender, showStatus, apiJson, loadDirectory, setDirectory,
    } = ctx;
    const playerForm = window.GoViewerPlayerForm;
    const formDialog = window.GoViewerUI.dialog(els.formDialog, {
      beforeClose: () => !state.saving,
      fallback: () => els.search,
      onClose() { if (!els.formDialog.open) state.activeForm = null; },
    });

    async function ensureEditorMeta(force = false) {
      if (state.editorMeta && !force) return state.editorMeta;
      const meta = await apiJson('/api/editor?lightweight=1');
      if (!meta.token || !meta.schemas?.players) throw new Error('无法读取编辑资料。');
      state.editorMeta = meta;
      return meta;
    }

    function applyEditModeUi() {
      const on = state.editMode;
      document.body.classList.toggle('edit-mode', on);
      els.editToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
      els.editToggle.textContent = on ? '退出编辑' : '编辑模式';
      els.createBtn.hidden = !on;
      els.statusSelect.hidden = !on;
      els.statusColHead.hidden = !on;
      for (const opt of els.sort.querySelectorAll('[data-edit-only]')) opt.hidden = !on;
      if (!on && state.filters.sort === 'status') state.filters.sort = 'default';
      applyFiltersAndRender();
    }

    async function openCreateModal() {
      try {
        const meta = await ensureEditorMeta();
        state.activeForm = {mode: 'create'};
        els.formTitle.textContent = '新建人物档案';
        els.formSubmit.textContent = '创建人物档案';
        els.formSimilar.innerHTML = '';
        els.formStatus.textContent = '';
        playerForm.render(els.formFields, meta.schemas.players);
        formDialog.open();
        els.formFields.querySelector('input,textarea')?.focus();
      } catch (error) {
        showStatus(error.message || '无法加载新建表单。');
      }
    }

    async function openEditModal(playerId) {
      try {
        const data = await apiJson(`/api/records/players/${encodeURIComponent(playerId)}`);
        state.activeForm = {
          mode: 'edit',
          id: playerId,
          revision: data.revision,
        };
        els.formTitle.textContent = `编辑人物档案 · ${(data.record && data.record.name_zh) || playerId}`;
        els.formSubmit.textContent = '保存修改';
        els.formSimilar.innerHTML = '';
        els.formStatus.textContent = '';
        playerForm.render(els.formFields, data.fields, data.record);
        formDialog.open();
        els.formFields.querySelector('input,textarea')?.focus();
      } catch (error) {
        showStatus(error.message || '无法读取该人物档案。');
      }
    }

    async function submitPlayerForm(confirmDuplicate = false) {
      if (!state.activeForm || state.saving) return;
      const form = state.activeForm;
      const fields = playerForm.changes(els.formFields, {omitEmpty: form.mode === 'create'});
      if (form.mode === 'create' && !fields.name_zh) {
        els.formStatus.textContent = '简体中文姓名不能为空。';
        return;
      }

      state.saving = true;
      for (const button of [els.formSubmit, els.formCancel, els.formClose]) button.disabled = true;
      els.formStatus.textContent = '正在保存…';
      try {
        const meta = await ensureEditorMeta();
        const headers = {'Content-Type': 'application/json', 'X-Editor-Token': meta.token};
        let response;
        if (form.mode === 'create') {
          response = await playerForm.create(apiJson, meta.token, fields, confirmDuplicate);
        } else {
          response = await apiJson('/api/records', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              table: 'players',
              id: form.id,
              revision: form.revision,
              fields,
            }),
          });
        }
        if (els.formDialog.open) els.formDialog.close();
        try {
          setDirectory(await loadDirectory());
          applyFiltersAndRender();
          showStatus(response.refresh_pending ? '已保存。相关页面资料尚未同步。' : '');
        } catch (error) {
          showStatus('已保存。人物档案刷新失败。', true);
        }
      } catch (error) {
        if (form.mode === 'create' && !confirmDuplicate && playerForm.showDuplicates(els.formSimilar, error)) {
          els.formSimilar.insertAdjacentHTML('beforeend', '<button type="button" class="btn btn-sm btn-gold" id="playersConfirmDuplicateBtn">确认不同人物，仍然创建</button>');
          els.formStatus.textContent = '发现重名提示，请确认后继续。';
          document.getElementById('playersConfirmDuplicateBtn')?.addEventListener('click', () => submitPlayerForm(true));
        } else {
          els.formStatus.textContent = error.message || '保存失败。';
        }
      } finally {
        state.saving = false;
        for (const button of [els.formSubmit, els.formCancel, els.formClose]) button.disabled = false;
      }
    }

    async function enterEditMode({resuming = false} = {}) {
      els.editToggle.disabled = true;
      try {
        await ensureEditorMeta(true);
        state.editMode = true;
        showStatus('');
        applyEditModeUi();
      } catch (error) {
        if (resuming) applyEditModeUi();
        showStatus(error.message || '无法进入编辑模式。');
      } finally {
        els.editToggle.disabled = false;
      }
    }

    function bindEditEvents() {
      els.editToggle?.addEventListener('click', async () => {
        if (!state.editMode) {
          await enterEditMode();
        } else {
          state.editMode = false;
          state.filters.status = '';
          applyEditModeUi();
        }
      });

      els.createBtn?.addEventListener('click', openCreateModal);
      els.form?.addEventListener('submit', event => { event.preventDefault(); submitPlayerForm(false); });
      els.formClose?.setAttribute('data-ui-dialog-close', '');
      els.formCancel?.setAttribute('data-ui-dialog-close', '');
    }

    return {
      enterEditMode,
      applyEditModeUi,
      openCreateModal,
      openEditModal,
      bindEditEvents,
    };
  }

  root.GoViewerPlayersEditor = { create };
})(window);
