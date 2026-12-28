/* Unified brand watermark footer for all site image exports (PNG & SVG). */
(function (rootScope) {
  'use strict';

  const BRAND_TEXT = '经纬·WeiqiStats';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const FALLBACK_FONT = '"Noto Serif SC Subset","Source Han Serif SC","Noto Serif SC","Songti SC",serif';
  // Same mark as assets/logo.svg and the site masthead. Inline geometry is safe in serialized SVG/PNG.
  const MARK_PATH = 'M11.315 10.908A8.5 8.5 0 1 1 21.092 20.685A9.4 9.4 0 0 0 11.315 10.908Z';

  function createMark(doc, color) {
    const mark = doc.createElementNS(SVG_NS, 'svg');
    mark.setAttribute('viewBox', '0 0 32 32');
    mark.setAttribute('aria-hidden', 'true');
    mark.setAttribute('class', 'export-brand-mark');
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', MARK_PATH);
    path.setAttribute('fill', color);
    mark.appendChild(path);
    const circle = doc.createElementNS(SVG_NS, 'circle');
    for (const [key, value] of Object.entries({cx: 11.7, cy: 20.3, r: 6.7, fill: 'none', stroke: color, 'stroke-width': 2.2})) {
      circle.setAttribute(key, String(value));
    }
    mark.appendChild(circle);
    return mark;
  }

  function measureBrand(text, family, size) {
    if (typeof document !== 'undefined') {
      const ctx = document.createElement('canvas').getContext('2d');
      if (ctx) {
        ctx.font = `700 ${size}px ${family}`;
        return Math.ceil(ctx.measureText(text).width);
      }
    }
    return Math.ceil([...text].reduce((n, ch) => n + (/[^\x00-\x7f]/.test(ch) ? size : size * .58), 0));
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function metrics(width, fontScale = 1) {
    const safeWidth = Math.max(1, Number(width) || 960);
    const scale = clamp(Number(fontScale) || 1, 0.85, 1.5);
    let baseSize = safeWidth < 420 ? 13 : 15;
    if (safeWidth > 3200) {
      baseSize = clamp(Math.round(17 + (safeWidth - 3200) / 800), 17, 20);
    } else if (safeWidth > 1600) {
      baseSize = 16;
    }
    const fontSize = Math.round(baseSize * scale * 10) / 10;
    const paddingTop = Math.round(fontSize * 0.7);
    const paddingBottom = Math.round(fontSize * 0.75);
    const iconSize = Math.round(fontSize * 1.35);
    const iconGap = Math.round(fontSize * 0.35);
    const lineHeight = Math.max(iconSize, Math.round(fontSize * 1.4));
    const paddingX = safeWidth < 420 ? 12 : safeWidth > 2000 ? 24 : 18;
    const height = paddingTop + lineHeight + paddingBottom;
    return {
      fontSize,
      lineHeight,
      iconSize,
      iconGap,
      paddingTop,
      paddingBottom,
      paddingX,
      height,
      letterSpacing: '0.04em',
      align: safeWidth < 420 ? 'center' : 'right',
    };
  }

  function detectDarkTheme(options = {}) {
    if (options.forceLight) return false;
    if (options.theme === 'light') return false;
    if (options.theme === 'dark') return true;
    if (typeof document === 'undefined' || !document.body) return false;
    if (document.body.classList.contains('export-force-light')) return false;
    return Boolean(
      document.documentElement?.classList.contains('dark') ||
      document.body.getAttribute('data-theme') === 'dark'
    );
  }

  function resolvePalette(options = {}) {
    const isDark = detectDarkTheme(options);
    const style = typeof document !== 'undefined' && document.body ? getComputedStyle(document.body) : null;
    const token = (name, fallback) => !options.theme && style?.getPropertyValue(name).trim() || fallback;
    return {
      isDark,
      color: options.color || token('--text-secondary', isDark ? 'rgb(154, 160, 175)' : 'rgb(93, 96, 102)'),
      borderColor: options.borderColor || (isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.10)'),
      fontFamily: options.fontFamily || style?.getPropertyValue('--font-display').trim() || FALLBACK_FONT,
    };
  }

  function createHtmlFooter(options = {}) {
    if (typeof document === 'undefined') return null;
    const width = Number(options.width) || 960;
    const m = metrics(width, options.fontScale);
    const palette = resolvePalette(options);
    const bar = document.createElement('div');
    bar.setAttribute('data-export-watermark', 'brand');
    const padX = options.paddingX != null ? options.paddingX : m.paddingX;
    const marginTop = options.marginTop != null ? options.marginTop : (options.hasUpperNote ? 10 : 8);
    Object.assign(bar.style, {
      boxSizing: 'border-box',
      width: '100%',
      margin: `${marginTop}px 0 0`,
      padding: `${m.paddingTop}px ${padX}px ${m.paddingBottom}px`,
      borderTop: `1px solid ${palette.borderColor}`,
      color: palette.color,
      fontFamily: palette.fontFamily,
      fontSize: `${m.fontSize}px`,
      fontWeight: '700',
      lineHeight: `${m.lineHeight}px`,
      letterSpacing: 'normal',
      display: 'flex',
      alignItems: 'center',
      justifyContent: m.align === 'center' ? 'center' : 'flex-end',
      gap: `${m.iconGap}px`,
      whiteSpace: 'nowrap',
      opacity: '0.96',
      flex: 'none',
    });
    const mark = createMark(document, palette.color);
    Object.assign(mark.style, {width: `${m.iconSize}px`, height: `${m.iconSize}px`, flex: 'none'});
    const label = document.createElement('span');
    label.textContent = options.text || BRAND_TEXT;
    bar.append(mark, label);
    return bar;
  }

  function appendSvgWatermark(svgEl, options = {}) {
    if (!svgEl) return null;
    const doc = svgEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    const vbAttr = String(svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const vx = options.vx != null ? Number(options.vx) : (Number.isFinite(vbAttr[0]) ? vbAttr[0] : 0);
    const vy = options.vy != null ? Number(options.vy) : (Number.isFinite(vbAttr[1]) ? vbAttr[1] : 0);
    const vw = options.vw != null ? Number(options.vw) : (Number.isFinite(vbAttr[2]) ? vbAttr[2] : (Number(svgEl.getAttribute('width')) || 800));
    const vh = options.vh != null ? Number(options.vh) : (Number.isFinite(vbAttr[3]) ? vbAttr[3] : (Number(svgEl.getAttribute('height')) || 500));

    const m = metrics(vw, options.fontScale);
    const palette = resolvePalette(options);
    const extraHeight = m.height + 4;
    const nextVh = vh + extraHeight;

    svgEl.setAttribute('viewBox', `${vx} ${vy} ${vw} ${nextVh}`);
    svgEl.setAttribute('width', String(vw));
    svgEl.setAttribute('height', String(nextVh));

    // Extend the background rect if present so the watermark strip shares the exact canvas fill.
    const bgRect = options.bgRect || svgEl.querySelector('.chart-bg-rect') || svgEl.querySelector(':scope > rect');
    if (bgRect) {
      bgRect.setAttribute('height', String(nextVh));
    }

    const group = doc.createElementNS(SVG_NS, 'g');
    group.setAttribute('data-export-watermark', 'brand');

    const lineY = vy + vh + 4;
    const line = doc.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(vx + m.paddingX));
    line.setAttribute('x2', String(vx + vw - m.paddingX));
    line.setAttribute('y1', String(lineY));
    line.setAttribute('y2', String(lineY));
    line.setAttribute('stroke', palette.borderColor);
    line.setAttribute('stroke-width', '1');
    group.appendChild(line);

    const textEl = doc.createElementNS(SVG_NS, 'text');
    const label = options.text || BRAND_TEXT;
    const textWidth = measureBrand(label, palette.fontFamily, m.fontSize);
    const fullWidth = m.iconSize + m.iconGap + textWidth;
    const startX = m.align === 'center' ? vx + (vw - fullWidth) / 2 : vx + vw - m.paddingX - fullWidth;
    const centerY = lineY + m.paddingTop + m.lineHeight / 2;
    const mark = createMark(doc, palette.color);
    mark.setAttribute('x', String(startX));
    mark.setAttribute('y', String(centerY - m.iconSize / 2));
    mark.setAttribute('width', String(m.iconSize));
    mark.setAttribute('height', String(m.iconSize));
    mark.setAttribute('opacity', '0.96');
    group.appendChild(mark);
    textEl.setAttribute('x', String(startX + m.iconSize + m.iconGap));
    textEl.setAttribute('y', String(centerY + m.fontSize * 0.34));
    textEl.setAttribute('text-anchor', 'start');
    textEl.setAttribute('font-size', String(m.fontSize));
    textEl.setAttribute('font-family', palette.fontFamily);
    textEl.setAttribute('font-weight', '700');
    textEl.setAttribute('fill', palette.color);
    textEl.setAttribute('opacity', '0.96');
    textEl.textContent = options.text || BRAND_TEXT;
    group.appendChild(textEl);

    svgEl.appendChild(group);
    return {vx, vy, vw, vh: nextVh, extraHeight};
  }

  const api = {
    BRAND_TEXT,
    metrics,
    resolvePalette,
    createHtmlFooter,
    appendSvgWatermark,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    rootScope.GoViewerExportWatermark = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
