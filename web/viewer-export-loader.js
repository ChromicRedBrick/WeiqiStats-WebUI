/* Load the exporter only when the user opens the bracket export dialog. */
(() => {
  const button = document.getElementById('btnExportBracket');
  if (!button) return;
  function load(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = window.GoViewerUI.assetUrl(src);
      script.async = false;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error(src));
      };
      document.body.appendChild(script);
    });
  }

  let loading = false;
  button.addEventListener('click', async () => {
    if (loading) return;
    if (!window.GoViewerOpenExport) {
      loading = true;
      button.setAttribute('aria-busy', 'true');
      try {
        if (!window.GoViewerExportStyle) await load('viewer-export-style.js');
        if (!window.GoViewerExportWatermark) await load('viewer-export-watermark.js');
        await load('viewer-export.js');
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
