/* Load the exporter only when the user opens the bracket export dialog. */
(() => {
  const button = document.getElementById('btnExportBracket');
  if (!button) return;
  let loading = false;
  button.addEventListener('click', async () => {
    if (loading) return;
    if (!window.GoViewerOpenExport) {
      loading = true;
      button.setAttribute('aria-busy', 'true');
      try {
        const scripts = [];
        if (!window.GoViewerExportStyle) scripts.push('viewer-export-style.js');
        if (!window.GoViewerExportWatermark) scripts.push('viewer-export-watermark.js');
        if (!window.GoViewerExportFrames) scripts.push('viewer-export-frames.js');
        await window.GoViewerUI.loadScripts([...scripts, 'viewer-export.js']);
        if (!window.GoViewerOpenExport) throw new Error('export');
      } catch {
        window.alert('导出组件加载失败，请重试。');
        return;
      } finally {
        button.removeAttribute('aria-busy');
        loading = false;
      }
    }
    if (!button.disabled && !button.hidden && document.body.dataset.spoiler !== 'hidden') {
      window.GoViewerOpenExport();
    }
  });
})();
