/* Shared DOM snapshot styling for comparison and bracket images. */
(function () {
  function copyElementStyle(source, copy, requireFlag = false) {
    const style = getComputedStyle(source);
    for (const key of style) {
      // Avoid logical/physical property duplicates overriding the export's crop offsets.
      if (/^(margin|padding|border|inset)-(block|inline)|^(min-|max-)?(block|inline)-size$/.test(key)) continue;
      copy.style.setProperty(key, style.getPropertyValue(key));
    }
    copy.style.setProperty('font-synthesis', 'auto');
    copy.style.transition = 'none'; copy.style.animation = 'none'; copy.style.caretColor = 'transparent';
    for (const attr of [...copy.attributes]) if (/^on/i.test(attr.name) || attr.name === 'id' || attr.name.startsWith('data-')) copy.removeAttribute(attr.name);
    if (style.position === 'sticky') copy.style.position = 'static';
    if (source.tagName === 'IMG') {
      const embedded = window.GO_EXPORT_FLAGS?.[source.getAttribute('src')];
      if (embedded) {
        copy.setAttribute('src', embedded);
        copy.removeAttribute('srcset');
      } else if (requireFlag) {
        throw new Error('旗帜导出资料缺失，请刷新页面后重试。');
      }
    }
  }
  window.GoViewerExportStyle = {copyElementStyle};
})();
