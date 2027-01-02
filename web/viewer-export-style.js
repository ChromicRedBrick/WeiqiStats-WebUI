/* Shared DOM snapshot styling and font embedding for image exports. */
(function () {
  const embeddedFontUrlCache = new Map();

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('font read failed'));
      reader.readAsDataURL(blob);
    });
  }

  async function embeddedFontCss(familyStacks) {
    const active = new Set();
    for (const stack of familyStacks || []) {
      for (const raw of String(stack || '').split(',')) {
        const name = raw.trim().replace(/^["']|["']$/g, '');
        if (name) active.add(name);
      }
    }
    if (!active.size) return '';
    const seen = new Set();
    const rules = [];
    for (const sheet of [...document.styleSheets]) {
      let cssRules;
      try { cssRules = sheet.cssRules; } catch { continue; }
      if (!cssRules) continue;
      for (const rule of [...cssRules]) {
        if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
        const family = String(rule.style.getPropertyValue('font-family') || '').trim().replace(/^["']|["']$/g, '');
        if (!family || !active.has(family)) continue;
        const srcText = rule.style.getPropertyValue('src') || '';
        const match = /url\(\s*(['"]?)([^'")]+)\1\s*\)/.exec(srcText);
        if (!match) continue;
        let resolvedUrl;
        try { resolvedUrl = new URL(match[2], sheet.href || location.href).href; } catch { continue; }
        const weight = rule.style.getPropertyValue('font-weight').trim() || 'normal';
        const style = rule.style.getPropertyValue('font-style').trim() || 'normal';
        const dedupKey = `${family}|${weight}|${style}|${resolvedUrl}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        try {
          if (!embeddedFontUrlCache.has(resolvedUrl)) {
            embeddedFontUrlCache.set(resolvedUrl, (async () => {
              const resp = await fetch(resolvedUrl);
              if (!resp.ok) return '';
              const rawData = await blobToDataUrl(await resp.blob());
              const mime = /\.woff2(?:[?#]|$)/i.test(resolvedUrl) ? 'font/woff2'
                : /\.woff(?:[?#]|$)/i.test(resolvedUrl) ? 'font/woff'
                : 'application/font-woff2';
              return rawData.replace(/^data:[^;]*;/, `data:${mime};`);
            })().catch(() => ''));
          }
          const dataUrl = await embeddedFontUrlCache.get(resolvedUrl);
          if (!dataUrl) continue;
          const safeFamily = family.replace(/["<>]/g, '');
          const format = /\.woff2(?:[?#]|$)/i.test(resolvedUrl) ? ' format("woff2")'
            : /\.woff(?:[?#]|$)/i.test(resolvedUrl) ? ' format("woff")' : '';
          rules.push(`@font-face{font-family:"${safeFamily}";src:url("${dataUrl}")${format};font-weight:${weight};font-style:${style};}`);
        } catch {
          // 离线或跨域读取失败时回退系统字体，不阻断导出。
        }
      }
    }
    return rules.join('');
  }

  function copyElementStyle(source, copy, requireFlag = false) {
    const style = getComputedStyle(source);
    for (const key of style) {
      // Avoid logical/physical property duplicates overriding the export's crop offsets.
      if (/^(margin|padding|border|inset)-(block|inline)|^(min-|max-)?(block|inline)-size$/.test(key)) continue;
      copy.style.setProperty(key, style.getPropertyValue(key));
    }
    copy.style.setProperty('font-synthesis', 'auto');
    copy.style.transition = 'none'; copy.style.animation = 'none'; copy.style.caretColor = 'transparent';
    for (const attr of [...copy.attributes]) if (/^on/i.test(attr.name) || attr.name === 'id' || (attr.name.startsWith('data-') && attr.name !== 'data-export-watermark')) copy.removeAttribute(attr.name);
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
  // Use the same fonts that sized the live labels, including the body text and figures.
  async function embedSvgFonts(svg, stacks) {
    if (!stacks) {
      const body = getComputedStyle(document.body);
      stacks = [body.fontFamily, ...['--font-ui', '--font-display', '--font-mono'].map(key => body.getPropertyValue(key))];
    }
    const css = await embeddedFontCss(stacks);
    return css ? svg.replace(/<svg\b[^>]*>/, tag => tag + `<defs><style>${css}</style></defs>`) : svg;
  }

  window.GoViewerExportStyle = {copyElementStyle, embeddedFontCss, embedSvgFonts};
})();
