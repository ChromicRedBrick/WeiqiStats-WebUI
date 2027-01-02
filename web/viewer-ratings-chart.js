/* 等级分高保真可视化图表引擎（继承自原始 Go Ranking Tools）：
 * 支持 5 种核心走势图表模式与月度对比三大分析图表：
 * 1. 单人-独立双线（左轴等级分，右轴当月排名倒置）
 * 2. 单人-点圈标注（等级分曲线，点圈标注当月名次）
 * 3. 多人-对比等级分（多位棋手等级分折线重叠对比）
 * 4. 多人-对比排名（多位棋手排名对比曲线，Y 轴倒置）
 * 5. 双人-分差图（基准线 0，红蓝填充领先区域的分差走势）
 * 月度对比三大图表：
 * A. Top N 涨跌排行榜条形图
 * B. 前后等级分散点图 (45度对角线参考)
 * C. 分值变动分布直方图
 * 支持平滑样条、图例悬停聚焦、十字准线点位发光圈、全屏大图、数据复制与高清 PNG/无损 SVG 导出。
 */
(function () {
'use strict';

const MODES = {
  'single-dual': '双线叠加',
  'single-rating': '等级分',
  'single-rank': '排名',
  'single-circle': '单人-点圈标注',
  'single-metric': '单人-单指标',
  'multi-rating': '多人-对比等级分',
  'multi-rank': '多人-对比排名',
  'two-diff': '双人-分差图'
};

const PALETTE = [
  '#4f46e5', // 0: 靛（等级分默认）
  '#0891b2', // 1: 青蓝（排名默认）
  '#d97706', // 2: 琥珀金
  '#7c3aed', // 3: 紫罗兰
  '#059669', // 4: 翡翠绿
  '#ea580c', // 5: 橙红
  '#db2777', // 6: 桃粉
  '#4b5563', // 7: 石板灰
  '#2563eb', // 8: 皇家蓝
  '#b42318'  // 9: 赤红
];

const DARK_PALETTE = [
  '#a5a0ff',
  '#22d3ee',
  '#fbbf24',
  '#c4b5fd',
  '#34d399',
  '#fb923c',
  '#f472b6',
  '#94a3b8',
  '#60a5fa',
  '#ff9e9e'
];

const CHART_ICON_NAMES = {"chart": "chart-line", "bar": "chart-column", "trend": "trending-up", "scatter": "chart-scatter", "download": "download", "expand": "expand", "copy": "copy", "table": "table-2", "close": "x", "search": "search", "folder": "folder", "zap": "zap", "check": "check", "info": "info", "users": "users", "undo": "undo-2"};

function iconSvg(name, size = 14) {
  return window.GoViewerIcons.svg(CHART_ICON_NAMES[name] || CHART_ICON_NAMES.chart, {size, className: 'ratings-btn-icon'});
}

function getThemeColors(forceTheme = null) {
  const activeDark = Boolean(document.documentElement.classList.contains('dark') ||
    document.body?.getAttribute('data-theme') === 'dark' ||
    window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  const isDark = forceTheme === 'dark'
    ? true
    : (forceTheme === 'light' ? false : activeDark);
  const traditional = true;
  const useDomTokens = Boolean(document.body && (forceTheme === null || isDark === activeDark));
  const tokens = useDomTokens ? getComputedStyle(document.body) : null;
  const token = (name, fallback) => tokens?.getPropertyValue(name).trim() || fallback;
  const fallbackSeries = isDark ? DARK_PALETTE : PALETTE;
  return {
    isDark,
    traditional,
    bg: token('--chart-bg', token('--bg-secondary', isDark ? '#1b1d23' : '#ffffff')),
    text: token('--text-main', isDark ? '#eff0f5' : '#202124'),
    textMuted: token('--text-muted', isDark ? '#9aa0af' : '#5d6066'),
    onAccent: token('--on-accent', isDark ? '#14151a' : '#ffffff'),
    award: token('--award', isDark ? '#dbbd7c' : '#8a6a1f'),
    grid: token('--chart-grid', isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(32, 33, 36, 0.06)'),
    gridDashed: token('--chart-grid-dashed', isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(32, 33, 36, 0.12)'),
    axis: token('--chart-axis', isDark ? '#454b58' : '#c9c7c0'),
    primaryLine: token('--chart-rating-line', fallbackSeries[0]),
    rankLine: token('--chart-rank-line', fallbackSeries[1]),
    zeroLine: token('--text-muted', isDark ? '#9aa0af' : '#5d6066'),
    up: token('--chart-up', isDark ? '#ff9e9e' : '#b42318'),
    down: token('--chart-down', isDark ? '#6fd3b0' : '#1f7a4d'),
    neutral: token('--chart-neutral', isDark ? '#94a3b8' : '#64748b'),
    series: fallbackSeries.map((fb, idx) => token(`--chart-series-${idx + 1}`, fb))
  };
}

function extractMonthKey(str) {
  const m = String(str || '').match(/(\d{4})年(\d{1,2})月/);
  if (m) return parseInt(m[1], 10) * 100 + parseInt(m[2], 10);
  const m2 = String(str || '').match(/^(\d{4})(\d{2})$/);
  if (m2) return parseInt(m2[1], 10) * 100 + parseInt(m2[2], 10);
  return 0;
}

function plotTimeKey(item, isDate) {
  const date = isDate ? String(item.date || item.month_str || '') : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? Number(date.replaceAll('-', '')) : Number(item.month_key) || 0;
}

function parseDateMs(str) {
  if (!str) return null;
  const s = String(str).trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : null;
}

function buildDateAxisTicks(minTs, maxTs, sparse = false) {
  const spanDays = Math.max(1, (maxTs - minTs) / 86400000);
  const startDt = new Date(minTs);
  const endDt = new Date(maxTs);
  const startYear = startDt.getUTCFullYear();
  const endYear = endDt.getUTCFullYear();
  const ticks = [];

  if (spanDays >= 900) {
    const yearSpan = Math.max(1, endYear - startYear);
    const stepYears = calendarYearStep(yearSpan + 1, sparse ? 6 : 14);
    const firstTickYear = Math.ceil(startYear / stepYears) * stepYears;
    for (let y = firstTickYear; y <= endYear; y += stepYears) {
      const ts = Date.UTC(y, 0, 1);
      if (ts >= minTs && ts <= maxTs) {
        ticks.push({ ts, label: String(y) });
      }
    }
  } else if (spanDays >= 180) {
    const stepMonths = spanDays >= 450 ? 3 : 2;
    let y = startYear;
    let m = Math.floor(startDt.getUTCMonth() / stepMonths) * stepMonths;
    while (true) {
      const ts = Date.UTC(y, m, 1);
      if (ts > maxTs) break;
      if (ts >= minTs) {
        ticks.push({ ts, label: `${y}-${String(m + 1).padStart(2, '0')}` });
      }
      m += stepMonths;
      while (m >= 12) { m -= 12; y += 1; }
    }
  } else {
    const count = sparse ? 4 : 6;
    for (let i = 0; i <= count; i++) {
      const ts = minTs + (i / count) * (maxTs - minTs);
      const d = new Date(ts);
      const label = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      ticks.push({ ts, label });
    }
  }

  if (ticks.length === 0) {
    const d0 = new Date(minTs);
    ticks.push({ ts: minTs, label: d0.toISOString().slice(0, 10) });
  }
  return ticks;
}

function buildNiceLinearTicks(minVal, maxVal, targetCount = 5, minimumStep = 1) {
  const rawStep = Math.max(minimumStep, (maxVal - minVal) / targetCount);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = magnitude * [1, 2, 2.5, 5, 10].find(unit => unit * magnitude >= rawStep);
  const first = Math.floor(minVal / step);
  const last = Math.max(first + 1, Math.ceil(maxVal / step));
  return Array.from({length: last - first + 1}, (_, i) => +((first + i) * step).toPrecision(12));
}


function symmetricTicks(maxAbs) {
  const positive = buildNiceLinearTicks(0, maxAbs, 3);
  return [...positive.slice(1).reverse().map(value => -value), ...positive];
}

function ratingAxisTicks(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max(10, (max - min) * 0.04);
  return buildNiceLinearTicks(min - pad, max + pad);
}

function buildNiceRankTicks(maxRank, minRank = 1) {
  // 名次集中在较小的区间时，避免整条线被压到图底。
  if (minRank > 10 && minRank > maxRank / 2) {
    return buildNiceLinearTicks(minRank - 2, maxRank + 2, 5, 2).filter(Number.isInteger);
  }
  return maxRank <= 5 ? [1, 2, 3, 4, 5] :
    [1, ...buildNiceLinearTicks(0, maxRank, 5, maxRank <= 10 ? 2 : 5).slice(1)];
}

function extremeIndexes(values) {
  return new Set([values.indexOf(Math.min(...values)), values.indexOf(Math.max(...values))]);
}

function calendarYearStep(yearSpan, limit) {
  return [1, 2, 3, 5].find(step => yearSpan / step <= limit) || 5;
}

function buildTimeLabels(timeStrings, sparse = false, keys = timeStrings.map(extractMonthKey)) {
  if (!timeStrings.length) return [];
  const first = keys[0];
  const last = keys.at(-1);
  const firstYear = Math.floor(first / 100);
  const lastYear = Math.floor(last / 100);
  const span = (lastYear - firstYear) * 12 + (last % 100) - (first % 100) + 1;
  const yearStep = calendarYearStep(lastYear - firstYear + 1, sparse ? 6 : 14);
  let yearShown;
  const labels = keys.map((key, index) => {
    if (!key) return index === 0 ? timeStrings[index] : '';
    const year = Math.floor(key / 100);
    const month = key % 100;
    if (span > 36) return month === 1 && year % yearStep === 0 ? String(year) : '';
    if ((span > (sparse ? 7 : 12)) && month % (sparse && span > 24 ? 6 : 3) !== 1) return '';
    const label = year !== yearShown ? `${year}年${month}月` : `${month}月`;
    yearShown = year;
    return label;
  });
  if (!labels.some(Boolean)) labels[0] = timeStrings[0];
  return labels;
}

// 智能判断点位是否应绘制常驻数值标签（防止多于25点时文字糊成一片）
function shouldDisplayLabel(idx, valList, total, isRank = false) {
  if (isRank && idx > 0 && valList[idx] === valList[idx - 1]) return false;
  if (total <= 12) return true;
  if (idx === 0 || idx === total - 1) return true;
  const v = valList[idx];
  const prev = valList[idx - 1];
  const next = valList[idx + 1];

  if (isRank) {
    return v !== next;
  }

  const maxV = Math.max(...valList);
  const minV = Math.min(...valList);
  if (v === maxV || v === minV) return true;

  if ((v > prev && v > next) || (v < prev && v < next)) {
    return true;
  }
  if (total <= 24 && idx % 2 === 0) return true;
  return false;
}

// 仿 Go-Ranking-Tool _draw_anti_overlap_labels：横向去密 + 纵向迭代排斥 + 细引线
function placePointLabels(svg, candidates, bounds, options = {}) {
  if (!candidates || candidates.length === 0) return;
  const {
    fontSize = 8.5,
    fontWeight = '600',
    minXSpacing = 40,
    leaderColor = null,
    maxLabels = 24,
    keepAll = false
  } = options;

  const sortedByPrio = candidates.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
  const accepted = [];

  for (const item of sortedByPrio) {
    if (accepted.length >= maxLabels && (item.priority || 0) < 3) continue;
    const estWidth = Math.max(minXSpacing, String(item.text || '').length * (fontSize * 0.85) + 12);
    const conflict = accepted.some(acc => {
      const accW = Math.max(minXSpacing, String(acc.text || '').length * (fontSize * 0.85) + 12);
      const sameZone = Math.abs(acc.anchorY - item.anchorY) < 32;
      return sameZone && Math.abs(acc.x - item.x) < Math.max(estWidth, accW);
    });
    if (keepAll || !conflict) accepted.push(item);
  }

  const padTop = bounds.top + 13;
  const padBottom = bounds.top + bounds.height - 6;
  const padLeft = bounds.left + 16;
  const padRight = bounds.left + bounds.width - 16;

  // Rasterize each plotted curve once, including smoothed segments. Probe in SVG
  // coordinates so chart zoom and device pixel ratio do not affect placement.
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(bounds.width);
  canvas.height = Math.ceil(bounds.height);
  const ctx = canvas.getContext('2d');
  ctx.translate(-bounds.left, -bounds.top);
  for (const line of svg.querySelectorAll('path.chart-line')) {
    ctx.lineWidth = Number(line.getAttribute('stroke-width') || 2) + 3;
    ctx.stroke(new Path2D(line.getAttribute('d')));
  }
  ctx.font = fontWeight + ' ' + fontSize + 'px ' + (getComputedStyle(svg).fontFamily || 'sans-serif');
  const mask = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const hitsCurve = (x, y, half) => {
    const left = Math.max(0, Math.floor(x - half - bounds.left));
    const right = Math.min(canvas.width, Math.ceil(x + half - bounds.left));
    const bottom = Math.min(canvas.height, Math.ceil(y + 4 - bounds.top));
    for (let row = Math.max(0, Math.floor(y - fontSize - bounds.top)); row < bottom; row++) {
      for (let col = left; col < right; col++) {
        if (mask[(row * canvas.width + col) * 4 + 3]) return true;
      }
    }
    return false;
  };
  const placed = accepted.map(item => {
    const offset = item.offset !== undefined ? item.offset : 9;
    const preferAbove = item.preferAbove !== false;
    const halfW = Math.ceil(ctx.measureText(item.text).width / 2) + 4;
    const lx = Math.max(bounds.left + halfW, padLeft, Math.min(bounds.left + bounds.width - halfW, padRight, item.x));
    let ly = preferAbove ? item.anchorY - offset : item.anchorY + offset + 3;
    if (ly < padTop) ly = item.anchorY + offset + 4;
    if (ly > padBottom) ly = item.anchorY - offset;
    ly = Math.max(padTop, Math.min(padBottom, ly));
    return Object.assign({}, item, { lx, ly, halfW });
  });

  // 纵向迭代弛豫避免文字互压
  for (let pass = 0; pass < 14; pass++) {
    let moved = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const dx = Math.abs(a.lx - b.lx);
        const minW = a.halfW + b.halfW;
        const dy = b.ly - a.ly;
        const minH = fontSize + 4;
        if (dx < minW && Math.abs(dy) < minH) {
          const push = (minH - Math.abs(dy)) * 0.55;
          const dir = dy >= 0 ? 1 : -1;
          a.ly = Math.max(padTop, Math.min(padBottom, a.ly - dir * push));
          b.ly = Math.max(padTop, Math.min(padBottom, b.ly + dir * push));
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  const occupied = [];
  placed.forEach(item => {
    const {lx, halfW, anchorY} = item;
    const step = fontSize + 5;
    const choices = [item.ly];
    for (let n = 1; n <= 3; n++) choices.push(anchorY - n * step + 3, anchorY + n * step);
    let found = false;
    for (const x of [lx, lx + halfW + 6, lx - halfW - 6, lx + 2 * halfW + 8, lx - 2 * halfW - 8]) {
      if (x - halfW < bounds.left || x + halfW > bounds.left + bounds.width) continue;
      const free = choices.find(y => y >= padTop && y <= padBottom &&
        !occupied.some(p => Math.abs(p.lx - x) < p.halfW + halfW && Math.abs(p.ly - y) < step) &&
        !hitsCurve(x, y, halfW));
      if (free === undefined) continue;
      item.lx = x;
      item.ly = free;
      found = true;
      break;
    }
    if (!found && !keepAll) return;
    occupied.push(item);
    const dist = Math.hypot(item.lx - item.x, item.ly - item.anchorY);
    if (dist > 14) {
      const leader = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      leader.setAttribute('x1', item.x.toFixed(1));
      leader.setAttribute('y1', item.anchorY.toFixed(1));
      leader.setAttribute('x2', item.lx.toFixed(1));
      leader.setAttribute('y2', (item.ly > item.anchorY ? item.ly - fontSize * 0.8 : item.ly + 2).toFixed(1));
      leader.setAttribute('stroke', leaderColor || item.color);
      leader.setAttribute('stroke-width', '0.8');
      leader.setAttribute('stroke-opacity', '0.55');
      leader.setAttribute('pointer-events', 'none');
      svg.appendChild(leader);
    }

    const lbl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    lbl.setAttribute('class', 'chart-point-label');
    lbl.setAttribute('x', item.lx.toFixed(1));
    lbl.setAttribute('y', item.ly.toFixed(1));
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('fill', item.color);
    lbl.setAttribute('font-size', String(fontSize));
    lbl.setAttribute('font-weight', fontWeight);
    lbl.setAttribute('paint-order', 'stroke');
    lbl.setAttribute('stroke', svg.querySelector('.chart-bg-rect')?.getAttribute('fill') || 'var(--bg-secondary)');
    lbl.setAttribute('stroke-width', '3.5');
    lbl.setAttribute('stroke-linejoin', 'round');
    lbl.textContent = item.text;
    svg.appendChild(lbl);
  });
}

// 精确将鼠标事件坐标映射为 SVG viewBox 内部坐标，消灭 CSS 缩放/居中产生的坐标漂移
// =============================================================================
// 多系列绘制辅助：稳定配色、缺月切段、概览采样、端点直标、标注档位
// =============================================================================

function stableHash(str) {
  let hash = 2166136261;
  const text = String(str || '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function playerColorKey(player) {
  return String(player?.player_id || player?.player_clean || player?.name || '');
}

// 同一组棋手无论选择顺序如何都得到同一套颜色；隐藏某条线不改变其余颜色。
// 已出现过的棋手颜色写入本地记忆，后续新增棋手只占用未使用色位，不重排旧颜色。
const PLAYER_COLOR_STORAGE_KEY = 'go_viewer_rating_player_colors_v1';
let playerColorRegistry = null;

function loadPlayerColorRegistry() {
  if (playerColorRegistry) return playerColorRegistry;
  playerColorRegistry = new Map();
  try {
    const raw = localStorage.getItem(PLAYER_COLOR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.entries(parsed).forEach(([key, value]) => {
          const index = Number(value);
          if (key && Number.isInteger(index) && index >= 0) playerColorRegistry.set(key, index);
        });
      }
    }
  } catch (_) {}
  return playerColorRegistry;
}

function savePlayerColorRegistry() {
  if (!playerColorRegistry) return;
  try {
    const plain = {};
    playerColorRegistry.forEach((value, key) => { plain[key] = value; });
    localStorage.setItem(PLAYER_COLOR_STORAGE_KEY, JSON.stringify(plain));
  } catch (_) {}
}

function getPlayerColors(players) {
  const palette = getThemeColors(document.body.dataset.theme).series;
  const map = buildPlayerColorMap(players, palette);
  return new Map(players.map(player => [player, map.get(playerColorKey(player))]));
}

function cyclePlayerColor(player, players) {
  const palette = getThemeColors(document.body.dataset.theme).series;
  const map = buildPlayerColorMap(players, palette);
  const key = playerColorKey(player);
  const start = palette.indexOf(map.get(key));
  const occupied = new Set([...map].filter(([other]) => other !== key).map(([, color]) => color));
  for (let offset = 1; offset < palette.length; offset++) {
    const next = (start + offset) % palette.length;
    if (occupied.has(palette[next])) continue;
    loadPlayerColorRegistry().set(key, next);
    savePlayerColorRegistry();
    return true;
  }
  return false;
}

function colorDistance(a, b) {
  const rgb = c => /^#[0-9a-f]{6}$/i.test(c) ? c.slice(1).match(/../g).map(h => parseInt(h, 16)) : null;
  const first = rgb(a), second = rgb(b);
  return first && second ? Math.hypot(...first.map((v, i) => v - second[i])) : 0;
}

// 图例、明细和曲线均使用隐藏前的完整色表，按棋手标识稳定分配线型。
const PAIR_DISTANCE = 120;
function playerDashes(colors, mode) {
  const lines = new Map([...colors.keys()].map(key => [key, mode === 'multi-rank' ? '4 3' : '']));
  if (colors.size === 2 && mode !== 'two-diff' && colorDistance(...colors.values()) < PAIR_DISTANCE) {
    const [first, second] = [...colors.keys()].sort();
    lines.set(first, '');
    lines.set(second, '6 4');
  }
  return lines;
}

function getPlayerDashes(colors, mode) {
  const lines = playerDashes(new Map([...colors].filter(([, c]) => c).map(([p,c]) => [playerColorKey(p),c])), mode);
  return new Map([...colors.keys()].map(p => [p, lines.get(playerColorKey(p))]));
}

function buildPlayerColorMap(players, palette) {
  const colors = Array.isArray(palette) && palette.length > 0 ? palette : PALETTE;
  const registry = loadPlayerColorRegistry();
  const keys = Array.from(new Set((players || [])
    .filter(player => !Array.isArray(player.history) || player.history.length > 0)
    .map(playerColorKey)
    .filter(Boolean))).sort();
  const map = new Map();
  const used = new Set();
  const remembered = new Set(registry.values());
  let changed = false;

  // 先保留本图已有的色位，再给新棋手或撞色的棋手分配色位。
  for (const key of keys) {
    const index = registry.get(key);
    if (!Number.isInteger(index) || index < 0 || index >= colors.length) continue;
    if (used.has(index) && keys.length !== 2) continue;
    map.set(key, colors[index]);
    used.add(index);
  }
  for (const key of keys) {
    if (map.has(key)) continue;
    // 优先使用主题、琥珀、紫、灰，保留用户手动换色后的色位。
    const candidates = [0, 2, 3, 7, 6, 1, 5, 8, 4, 9].filter(i => i < colors.length);
    const minimum = keys.length === 2 ? PAIR_DISTANCE : 60;
    const distinct = i => !used.has(i) && [...used].every(k => colorDistance(colors[i], colors[k]) >= minimum);
    const index = candidates.find(i => distinct(i) && !remembered.has(i))
      ?? candidates.find(distinct) ?? candidates.find(i => !used.has(i))
      ?? stableHash(key) % colors.length;
    if (!registry.has(key)) {
      registry.set(key, index);
      remembered.add(index);
      changed = true;
    }
    used.add(index);
    map.set(key, colors[index]);
  }

  if (keys.length > 0 && changed) savePlayerColorRegistry();
  return map;
}

function monthGap(prevKey, nextKey) {
  const prev = Number(prevKey);
  const next = Number(nextKey);
  if (!Number.isFinite(prev) || !Number.isFinite(next)) return 0;
  return Math.round(next / 100) * 12 + (next % 100) - (Math.round(prev / 100) * 12 + (prev % 100));
}

// 月度轴按连续日历月切段；缺失月份不连线、不补零。
function splitMonthPoints(points) {
  const segments = [];
  let current = [];
  const keyOf = point => point?.h?.month_key ?? point?.month_key;
  (points || []).forEach(point => {
    const key = keyOf(point);
    if (current.length > 0 && monthGap(keyOf(current[current.length - 1]), key) !== 1) {
      segments.push(current);
      current = [];
    }
    current.push(point);
  });
  if (current.length > 0) segments.push(current);
  return segments;
}

function pathForPoints(points, smooth, clampSegment = false) {
  if (!points || points.length === 0) return '';
  if (smooth && points.length > 2) return buildSplinePath(points, clampSegment);
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

const LABEL_MODES = new Set(['none', 'endpoint', 'extreme', 'all']);

function resolveLabelMode(rawMode, chartMode) {
  if (LABEL_MODES.has(rawMode)) return rawMode;
  return chartMode === 'multi-rating' || chartMode === 'multi-rank' ? 'endpoint' : 'all';
}

function labelWanted(mode, context) {
  if (mode === 'none') return false;
  if (mode === 'endpoint') return Boolean(context.isEndpoint);
  if (mode === 'extreme') return Boolean(context.isEndpoint || context.isExtreme);
  return Boolean(context.isEndpoint || context.isExtreme
    || shouldDisplayLabel(context.index, context.values, context.total, context.isRank));
}

const AVG_MONTH_MS = 2629800000;

// 日期轴概览采样：按时间桶保留首、末、最小、最大，避免长跨度逐局点压垮图面。
function sampleDatePoints(points, valueOf, options = {}) {
  const threshold = options.threshold || 420;
  const targetPoints = options.targetPoints || 320;
  if (!Array.isArray(points) || points.length <= threshold) return {points, info: null};
  const dated = points
    .map(point => ({point, ts: parseDateMs(point.date || point.month_str)}))
    .filter(item => item.ts !== null)
    .sort((a, b) => a.ts - b.ts);
  if (dated.length <= threshold) return {points, info: null};

  const minTs = dated[0].ts;
  const maxTs = dated[dated.length - 1].ts;
  const bucketCount = Math.max(24, Math.ceil(targetPoints / 3));
  const bucketMs = Math.max(1, (maxTs - minTs) / bucketCount);
  const buckets = new Map();
  dated.forEach(item => {
    const index = Math.min(bucketCount - 1, Math.floor((item.ts - minTs) / bucketMs));
    if (!buckets.has(index)) buckets.set(index, []);
    buckets.get(index).push(item);
  });

  const kept = [];
  Array.from(buckets.keys()).sort((a, b) => a - b).forEach(index => {
    const list = buckets.get(index);
    let first = list[0];
    let last = list[list.length - 1];
    let min = list[0];
    let max = list[0];
    const numeric = point => {
      const value = valueOf(point);
      return value === null || value === undefined || value === '' ? NaN : Number(value);
    };
    list.forEach(item => {
      const value = numeric(item.point);
      if (!Number.isFinite(value)) return;
      if (value < numeric(min.point)) min = item;
      if (value > numeric(max.point)) max = item;
    });
    const picked = Array.from(new Set([first, last, min, max])).sort((a, b) => a.ts - b.ts);
    picked.forEach(item => kept.push(item.point));
  });

  if (kept.length >= points.length * 0.92) return {points, info: null};
  return {
    points: kept,
    info: {
      original: points.length,
      kept: kept.length,
      bucketMonths: Math.max(1, Math.round(bucketMs / AVG_MONTH_MS))
    }
  };
}

// 多系列端点直标：末端靠近右边界的放入右侧留白，其余直接标在末点旁，
// 避免用长引线把“已结束的生涯”画成延伸至今的假曲线。
function placeEndLabels(svg, items, bounds, options = {}) {
  if (!items || items.length === 0) return;
  const fontSize = options.fontSize || 9;
  const plotRight = bounds.left + bounds.width;
  const gutterX = plotRight + 8;
  const top = bounds.top + 12;
  const bottom = bounds.top + bounds.height - 4;
  const estimateWidth = text => {
    let width = 0;
    for (const ch of String(text || '')) width += ch.charCodeAt(0) > 127 ? fontSize : fontSize * 0.58;
    return width;
  };
  const inPlace = [];
  const gutter = [];
  items.forEach(item => {
    const width = estimateWidth(item.text);
    if (item.x + 8 + width > plotRight - 4 || item.x >= plotRight - 96) gutter.push(item);
    else inPlace.push(item);
  });

  const drawLabel = (x, y, anchor, item) => {
    const anchorDot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    anchorDot.setAttribute('cx', item.x.toFixed(1));
    anchorDot.setAttribute('cy', item.y.toFixed(1));
    anchorDot.setAttribute('r', '2.6');
    anchorDot.setAttribute('fill', item.color);
    svg.appendChild(anchorDot);

    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('class', 'chart-point-label chart-endpoint-label');
    label.setAttribute('x', x.toFixed(1));
    label.setAttribute('y', y.toFixed(1));
    label.setAttribute('text-anchor', anchor);
    label.setAttribute('fill', item.color);
    label.setAttribute('font-size', String(fontSize));
    label.setAttribute('font-weight', '600');
    if (options.background) {
      label.setAttribute('stroke', options.background);
      label.setAttribute('stroke-width', '3');
      label.setAttribute('stroke-linejoin', 'round');
      label.setAttribute('paint-order', 'stroke');
    }
    label.textContent = item.text;
    svg.appendChild(label);
  };

  inPlace.forEach(item => {
    const width = estimateWidth(item.text);
    let anchor = 'start';
    let x = item.x + 7;
    if (x + width > plotRight - 4) {
      anchor = 'end';
      x = item.x - 7;
    }
    const y = Math.max(top, Math.min(bottom, item.y + fontSize * 0.35));
    drawLabel(x, y, anchor, item);
  });

  if (gutter.length === 0) return;
  const placed = gutter.slice().sort((a, b) => a.y - b.y);
  placed.forEach(item => { item.ly = Math.max(top, Math.min(bottom, item.y)); });
  const gap = fontSize + 5;
  for (let pass = 0; pass < 12; pass++) {
    for (let i = 1; i < placed.length; i++) {
      if (placed[i].ly - placed[i - 1].ly < gap) placed[i].ly = placed[i - 1].ly + gap;
    }
    if (placed[placed.length - 1].ly > bottom) {
      placed[placed.length - 1].ly = bottom;
      for (let i = placed.length - 2; i >= 0; i--) {
        if (placed[i + 1].ly - placed[i].ly < gap) placed[i].ly = placed[i + 1].ly - gap;
      }
    }
  }

  placed.forEach(item => {
    const ly = Math.max(top, Math.min(bottom, item.ly));
    const leader = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    leader.setAttribute('x1', item.x.toFixed(1));
    leader.setAttribute('y1', item.y.toFixed(1));
    leader.setAttribute('x2', (gutterX - 3).toFixed(1));
    leader.setAttribute('y2', ly.toFixed(1));
    leader.setAttribute('stroke', item.color);
    leader.setAttribute('stroke-width', '0.9');
    leader.setAttribute('stroke-opacity', '0.55');
    svg.appendChild(leader);

    drawLabel(gutterX, ly + fontSize * 0.35, 'start', item);
  });
}

function getSvgCoordinates(svg, e) {
  try {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      return pt.matrixTransform(ctm.inverse());
    }
  } catch (err) {}
  const rect = svg.getBoundingClientRect();
  const width = svg.viewBox?.baseVal?.width || 1000;
  const height = svg.viewBox?.baseVal?.height || 560;
  return {
    x: (e.clientX - rect.left) * (width / rect.width),
    y: (e.clientY - rect.top) * (height / rect.height)
  };
}

function escapeXml(unsafe) {
  return String(unsafe || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// 统一紧包围盒导出辅助：合并基准 viewBox 与所有可见图元的真实变换后包围盒，防止裁切边角文字
function computeTightSvgViewBox(svgEl, baseWidth, baseHeight, pad = 12) {
  let minX = 0;
  let minY = 0;
  let maxX = baseWidth;
  let maxY = baseHeight;

  if (svgEl && typeof svgEl.getBBox === 'function') {
    let baseInv = null;
    try {
      const baseCTM = svgEl.getScreenCTM();
      if (baseCTM) baseInv = baseCTM.inverse();
    } catch (e) {}

    const nodes = svgEl.querySelectorAll('text, path, circle, rect, line, polygon');
    nodes.forEach(node => {
      if (node.classList.contains('chart-overlay') ||
          node.classList.contains('chart-crosshair') ||
          node.classList.contains('chart-halo-group') ||
          node.getAttribute('fill') === 'transparent') {
        return;
      }
      if (node.tagName.toLowerCase() === 'rect' &&
          Number(node.getAttribute('width')) >= baseWidth &&
          Number(node.getAttribute('height')) >= baseHeight) {
        return;
      }
      try {
        const b = node.getBBox();
        if (!b || (b.width === 0 && b.height === 0)) return;
        const corners = [
          [b.x, b.y],
          [b.x + b.width, b.y],
          [b.x, b.y + b.height],
          [b.x + b.width, b.y + b.height]
        ];
        let elCTM = null;
        if (baseInv) {
          try {
            const nodeCTM = node.getScreenCTM();
            if (nodeCTM) elCTM = baseInv.multiply(nodeCTM);
          } catch (e) {}
        }
        corners.forEach(([cx, cy]) => {
          let tx = cx;
          let ty = cy;
          if (elCTM && typeof svgEl.createSVGPoint === 'function') {
            const pt = svgEl.createSVGPoint();
            pt.x = cx;
            pt.y = cy;
            const res = pt.matrixTransform(elCTM);
            tx = res.x;
            ty = res.y;
          }
          if (Number.isFinite(tx) && Number.isFinite(ty)) {
            minX = Math.min(minX, tx - pad);
            minY = Math.min(minY, ty - pad);
            maxX = Math.max(maxX, tx + pad);
            maxY = Math.max(maxY, ty + pad);
          }
        });
      } catch (e) {}
    });
  }

  return {
    vx: Math.floor(minX),
    vy: Math.floor(minY),
    vw: Math.ceil(maxX - minX),
    vh: Math.ceil(maxY - minY)
  };
}

async function svgStringToPngBlob(svgString, width, height, scale = 2) {
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (e) {}
  }
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = url;
  });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);

  return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

function triggerDownloadBlob(blob, filename) {
  if (!blob) return;
  const a = document.createElement('a');
  a.download = filename;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// 平滑三阶贝塞尔样条连接算法 (Cardinal/Catmull-Rom Spline)
function buildSplinePath(pts, clampSegment = false) {
  if (!pts || pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  if (pts.length === 2) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = i > 0 ? pts[i - 1] : pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = i < pts.length - 2 ? pts[i + 2] : p2;

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    const y1 = clampSegment ? Math.max(minY, Math.min(maxY, cp1y)) : cp1y;
    const y2 = clampSegment ? Math.max(minY, Math.min(maxY, cp2y)) : cp2y;
    d += ` C ${cp1x.toFixed(1)} ${y1.toFixed(1)}, ${cp2x.toFixed(1)} ${y2.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

async function downloadChart(renderer, filename, format) {
  await document.fonts.ready;
  const built = renderer._buildExportableSvg();
  if (!built) return null;
  built.svgString = await window.GoViewerExportStyle.embedSvgFonts(built.svgString);
  if (format === 'svg') {
    const blob = new Blob([built.svgString], {type: 'image/svg+xml;charset=utf-8'});
    triggerDownloadBlob(blob, `${filename}.svg`);
    return built;
  }
  const scale = 2;
  const blob = await svgStringToPngBlob(built.svgString, built.width, built.height, scale);
  if (!blob) return null;
  triggerDownloadBlob(blob, `${filename}.png`);
  renderer._lastExportInfo = {
    width: Math.round(built.width * scale),
    height: Math.round(built.height * scale),
    size: blob.size,
    filename: `${filename}.png`
  };
  return renderer._lastExportInfo;
}

class RatingChartRenderer {
  constructor(container, options = {}) {
    this.container = container;
    this.options = Object.assign({
      mode: 'single-dual',
      systemName: '等级分',
      sparseX: false,
      showLabels: true,
      labelMode: 'auto',       // 'auto' | 'none' | 'endpoint' | 'extreme' | 'all'
      showPoints: 'auto',       // 'auto' | true | false
      sampling: 'auto',         // 'auto' | 'all'；日期轴长跨度自动概览采样
      smooth: true,
      showGrid: true,
      ptSize: 'auto', // 'auto', 2, 4, 6, 8, 10
      lineWidth: 2,
      startKey: null,
      endKey: null,
      // 单人单指标模式（棋手独立页）与可访问性／主题参数：
      metric: 'rating',        // 'rating' | 'rank'
      theme: null,             // 'dark' | 'light'；null 时沿用工作区原有判断
      breakOnMissing: true,    // 缺月断线（不跨缺月连线）
      idPrefix: '',            // 容器内局部 ID 前缀；空串保持工作区既有固定 ID
      chartTitle: null,
      hideTitle: false,        // 隐藏 SVG 内置大标题（棋手页已由外部栏位提供）
      compactArchive: false,   // 棋手页嵌入图使用较短的画布与精简边距
      emptyText: null,
      axisLabel: null,
      annotations: null,       // 可选夺冠标注 [{month_key, date, label, detail}]
      onPointClick: null,      // 可选点击节点回调 ({month_key, date})
    }, options);

    this.data = null;
    this.svg = null;
    this.tooltip = null;
    this._destroyed = false;
    this._lastWidth = null;
    this._hiddenSeries = new Set();
    this._pendingFocusLegendKey = null;
    this._fullscreenRenderer = null;
    this._ownedModal = false;
    this._fullscreenKeyHandler = null;

    // 容器宽度变化（含隐藏后显示）时重绘；只按宽度阈值触发，避免自激循环。
    if (container && typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(entries => {
        if (this._destroyed || !this.data) return;
        const width = entries[0]?.contentRect?.width || 0;
        if (!width) return;
        if (this._lastWidth !== null && Math.abs(width - this._lastWidth) < 12) return;
        this._lastWidth = width;
        this.render();
      });
      this._resizeObserver.observe(container);
    }
  }

  setData(data, hiddenIndexes = []) {
    this.data = data;
    this._hiddenSeries.clear();
    for (const i of hiddenIndexes) {
      const key = playerColorKey(data?.players?.[i]);
      if (key) this._hiddenSeries.add(key);
    }
    this.render();
  }

  setOptions(newOpts) {
    Object.assign(this.options, newOpts);
    this.render();
  }

  // 页面当前有效主题：显式参数优先（人物页使用 body[data-theme]），
  // 否则维持工作区既有判断（html.dark 或系统偏好），避免影响旧调用方。
  _isDark() {
    if (this.options.theme === 'dark') return true;
    if (this.options.theme === 'light') return false;
    return Boolean(document.documentElement.classList.contains('dark') ||
      window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  }

  _ids() {
    const prefix = this.options.idPrefix;
    const containerId = this.container?.id;
    return {
      svg: prefix ? `${prefix}Svg` : (containerId === 'fullscreenChartContainer'
        ? 'fullscreenRatingsChartSvg' : 'ratingsChartSvg'),
      tooltip: prefix ? `${prefix}Tooltip` : 'chartTooltip',
      crosshair: prefix ? `${prefix}Crosshair` : 'chartCrosshair',
      halo: prefix ? `${prefix}Halo` : 'chartHoverHaloGroup',
    };
  }

  // 释放事件、观察器、tooltip 与本实例创建的全屏资源；可重复调用。
  destroy() {
    this._destroyed = true;
    if (this._resizeObserver) { this._resizeObserver.disconnect(); this._resizeObserver = null; }
    if (this._fullscreenKeyHandler) {
      window.removeEventListener('keydown', this._fullscreenKeyHandler, true);
      this._fullscreenKeyHandler = null;
    }
    if (this._fullscreenRenderer) { this._fullscreenRenderer.destroy(); this._fullscreenRenderer = null; }
    if (this._ownedModal) {
      document.getElementById('ratingsFullscreenModal')?.remove();
      this._ownedModal = false;
    }
    if (this.container) this.container.innerHTML = '';
    this.data = null;
    this.svg = null;
    this.tooltip = null;
    this._highlightHelper = null;
  }

  highlightMonth(keyOrDate) {
    if (this._highlightHelper) this._highlightHelper.showByKey(keyOrDate);
  }

  clearHighlight() {
    if (this._highlightHelper) this._highlightHelper.hide();
  }

  pinTime(key, label = '') {
    this.options.pinKey = key;
    this.options.pinLabel = label;
    // 采样曲线可能未包含表格选中的对局日，重绘时将该日加入采样。
    if (key && this._pinNeedsSample?.(key)) this.render();
    else this._drawPin?.();
  }

  hiddenIndexes() {
    const indexes = new Set();
    this.data?.players?.forEach((p,i) => {
      if (this._hiddenSeries.has(playerColorKey(p))) indexes.add(i);
    });
    return indexes;
  }

  togglePlayer(player, isolate = false) {
    if (isolate) this._isolateSeries(playerColorKey(player));
    else this._toggleSeries(playerColorKey(player));
  }


  render() {
    if (!this.container) return;
    this.container.innerHTML = '';
    this.svg = null;
    this._pinNeedsSample = this._drawPin = this._highlightHelper = null;

    if (!this.data || !this.data.players || this.data.players.length === 0) {
      this.container.innerHTML = '<div class="ratings-chart-empty">暂无图表数据，请先输入棋手查询。</div>';
      return;
    }

    const allPlayers = this.data.players;
    let players = allPlayers;
    let mode = this.options.mode;

    // 智能模式自动校验（与原始逻辑一致）
    if (mode === 'two-diff' && players.length !== 2) {
      mode = players.length > 1 ? 'multi-rating' : 'single-dual';
      this.options.mode = mode;
    } else if (players.length > 1 && (mode === 'single-dual' || mode === 'single-circle' || mode === 'single-metric')) {
      mode = 'multi-rating';
      this.options.mode = mode;
    } else if (players.length === 1 && (mode === 'multi-rating' || mode === 'multi-rank' || mode === 'two-diff')) {
      mode = 'single-dual';
      this.options.mode = mode;
    }

    // 时间范围筛选（支持常规月度网格与 GoRatings 连续日期轴）
    const isDateAxis = Boolean(
      this.options.timeScale === 'date'
      || this.data.time_scale === 'date'
      || allPlayers.some(p => (p.history || []).some(h => Boolean(h.date)))
      || (this.data.diff_series || []).some(d => Boolean(d.date))
    );

    const labelMode = resolveLabelMode(this.options.labelMode, mode);
    const showPoints = this.options.showPoints !== false;
    const colors = getThemeColors(this.options.theme);
    const colorMap = buildPlayerColorMap(allPlayers, colors.series);
    const dashes = playerDashes(colorMap, mode);
    if (this.options.workspace) {
      const color = player => colorMap.get(playerColorKey(player)) || colors.primaryLine;
      if (players.length === 1) colors.rankLine = colors.primaryLine = color(players[0]);
      if (mode === 'two-diff') [colors.up, colors.down] = players.map(color);
    }
    const notes = [];

    // 图例筛选：多人模式按隐藏集合过滤；其余模式忽略隐藏状态。
    if (mode === 'multi-rating' || mode === 'multi-rank') {
      players = allPlayers.filter(player => !this._hiddenSeries.has(playerColorKey(player)));
    }

    const hasBounds = Boolean(this.options.startKey && this.options.endKey);
    const start = hasBounds ? Math.min(this.options.startKey, this.options.endKey) : null;
    const end = hasBounds ? Math.max(this.options.startKey, this.options.endKey) : null;
    const lower = isDateAxis && start < 1000000 ? start * 100 + 1 : start;
    const upper = isDateAxis && end < 1000000 ? end * 100 + 31 : end;
    const inTimeRange = item => {
      if (!hasBounds) return true;
      let key = plotTimeKey(item, isDateAxis);
      if (!key) return true;
      if (isDateAxis && key < 1000000) key *= 100;
      return key >= lower && key <= upper;
    };
    // 断线后只有一个月的片段没有可见线段，自动点标记须保留它。
    const isolated = new WeakSet();
    const seriesSegments = points => {
      const segments = isDateAxis || !this.options.breakOnMissing ? [points] : splitMonthPoints(points);
      for (const segment of segments) {
        if (segment.length === 1) isolated.add(segment[0]);
      }
      return segments;
    };

    // 日期轴概览采样：长跨度逐局点只保留时间桶内的首末与极值；单指标详情页不抽样。
    if (isDateAxis && hasBounds) {
      players = players.map(player => ({...player, history: (player.history || []).filter(inTimeRange)}));
    }
    const originalMaxPts = players.reduce((max, player) => Math.max(max,
      (player.history || []).filter(inTimeRange).length), 0);
    if (isDateAxis && this.options.sampling !== 'all' && mode !== 'single-metric' && mode !== 'two-diff') {
      const samples = [];
      players = players.map(player => {
        const sampled = sampleDatePoints(player.history || [], item => item.public_rating);
        if (!sampled.info) return player;
        samples.push(sampled.info);
        const selected = (player.history || []).find(h => plotTimeKey(h, true) === this.options.pinKey);
        if (selected && !sampled.points.includes(selected)) {
          sampled.points.push(selected);
          sampled.points.sort((a, b) => plotTimeKey(a, true) - plotTimeKey(b, true));
        }
        return Object.assign({}, player, {history: sampled.points});
      });
      if (samples.length > 0) {
        const original = samples.reduce((sum, item) => sum + item.original, 0);
        const kept = samples.reduce((sum, item) => sum + item.kept, 0);
        const bucket = Math.max(...samples.map(item => item.bucketMonths));
        notes.push(`概览：${original.toLocaleString('zh-CN')} 个原始点按约 ${bucket} 个月抽样为 ${kept.toLocaleString('zh-CN')} 个；可在“密度”中选择全部。`);
      }
    }

    let allMonths = (this.data.months || []).slice();
    let minTs = null;
    let maxTs = null;

    if (isDateAxis) {
      const allTimestamps = [];
      const collectTs = list => {
        (list || []).forEach(item => {
          if (!item || !inTimeRange(item)) return;
          const ts = parseDateMs(item.date || item.month_str);
          if (ts !== null) allTimestamps.push(ts);
        });
      };
      players.forEach(p => {
        collectTs(p.history);
        collectTs(p.annual_snapshots);
      });
      collectTs(this.data.diff_series);
      if (allTimestamps.length === 0) {
        this.container.innerHTML = '<div class="ratings-chart-empty">选定时间范围内没有有效日期数据。</div>';
        return;
      }
      minTs = Math.min(...allTimestamps);
      maxTs = Math.max(...allTimestamps);
      if (minTs === maxTs) {
        minTs -= 15 * 86400000;
        maxTs += 15 * 86400000;
      }
    } else {
      if (hasBounds) allMonths = allMonths.filter(inTimeRange);
      if (allMonths.length === 0) {
        this.container.innerHTML = '<div class="ratings-chart-empty">选定时间范围内没有有效数据。</div>';
        return;
      }
    }

    // 保留月历中的空档，避免两次相隔多年的公布记录紧挨在一起。
    if (!isDateAxis && this.options.workspace && allMonths.length > 1) {
      const first = +allMonths[0].month_key, span = monthGap(first, allMonths.at(-1).month_key);
      if (span >= allMonths.length && span < 2400) {
        allMonths = Array.from({length: span + 1}, (_, i) => {
          const n = first % 100 - 1 + i;
          const year = Math.floor(first / 100) + Math.floor(n / 12);
          return {month_key: year * 100 + n % 12 + 1, month_str: year + '年' + (n % 12 + 1) + '月'};
        });
      }
    }
    const monthKeys = allMonths.map(m => m.month_key);
    const monthStrs = allMonths.map(m => m.month_str);
    const monthIndexMap = new Map();
    monthKeys.forEach((mk, i) => monthIndexMap.set(mk, i));

    const maxPlayerPts = players.reduce((m, p) => Math.max(m, (p.history || []).length), 0);
    const denseMode = isDateAxis && originalMaxPts > 220;
    const spanCountForSize = isDateAxis ? maxPlayerPts : monthKeys.length;
    const useSmooth = Boolean(this.options.smooth) && !denseMode;
    const shouldDrawPointDot = (idx, points, isExtreme) => this.options.showPoints === true ||
      isolated.has(points[idx]) || (this.options.workspace ? points.length <= 2 || isExtreme :
        (points.length <= 60 && (!isDateAxis || originalMaxPts <= 60)) || isExtreme || idx === 0 || idx === points.length - 1);

    // 自适应有效点大小（按时间跨度与对比人数分档平滑缩放，避免长跨度实心线过粗）
    let effPtSize = 6;
    const playerFactor = players.length > 2 ? 0.85 : 1;
    if (this.options.ptSize === 'auto' || !this.options.ptSize) {
      if (spanCountForSize > 200) effPtSize = 2.2;
      else if (spanCountForSize > 90) effPtSize = 2.0;
      else if (spanCountForSize > 60) effPtSize = 2.6;
      else if (spanCountForSize > 36) effPtSize = 3.4;
      else if (spanCountForSize > 20) effPtSize = 4.5;
      else effPtSize = 6;
      effPtSize = Math.max(1.8, Math.round(effPtSize * playerFactor * 10) / 10);
    } else {
      effPtSize = Number(this.options.ptSize) || 6;
    }

    // 棋手档案的指标切换在 SVG 外，图内只需为横轴与标签留出边距。
    const embeddedTrend = this.container.id === 'trendChartWrap';
    const compactArchive = mode === 'single-metric' && this.options.compactArchive;
    const containerWidth = this.container.clientWidth;
    const workspace = embeddedTrend && this.options.workspace;
    const width = workspace ? Math.max(320, containerWidth || 1000) :
      embeddedTrend || compactArchive ? Math.max(680, containerWidth || 1000) : 1000;
    const height = workspace ? (width < 550 ? 330 : Math.max(420, Math.min(510, innerHeight - 510))) :
      compactArchive ? 366 : 560;
    if (containerWidth) this._lastWidth = containerWidth;
    const endLabelGutter = (mode === 'multi-rating' || mode === 'multi-rank') &&
      (labelMode === 'endpoint' || labelMode === 'extreme') ? 118 : 0;
    const margin = {
      top: workspace ? 42 : compactArchive ? 22 : 68,
      right: (mode === 'single-dual' ? (workspace ? 52 : 70) : 38) + endLabelGutter,
      bottom: workspace ? 46 : compactArchive ? 34 : (embeddedTrend ? 68 : 96),
      left: workspace ? 52 : compactArchive ? 62 : 70
    };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;

    const ids = this._ids();

    // 窄容器（手机）保留画布字号与横向滚动，但把标题改为左对齐并稀疏横轴标签，
    // 避免固定 1000 宽画布在 390px 视口中把标题与月份文字裁掉。
    const compact = Boolean(this.container && this.container.clientWidth > 0 &&
      this.container.clientWidth < 620);

    const timeLabels = isDateAxis ? [] : buildTimeLabels(monthStrs, this.options.sparseX || compact, monthKeys);

    // X 坐标映射（支持离散月份与连续 UTC 日期轴）
    const getX = (mKey) => {
      if (isDateAxis) {
        const ts = parseDateMs(mKey);
        if (ts === null) return null;
        return margin.left + ((ts - minTs) / Math.max(1, maxTs - minTs)) * plotWidth;
      }
      const idx = monthIndexMap.get(mKey);
      if (idx === undefined) return null;
      if (monthKeys.length === 1) return margin.left + plotWidth / 2;
      return margin.left + (idx / (monthKeys.length - 1)) * plotWidth;
    };

    const inAxis = item => {
      if (!item) return false;
      if (!isDateAxis) return monthIndexMap.has(item.month_key);
      if (!inTimeRange(item)) return false;
      const ts = parseDateMs(item.date || item.month_str);
      return ts !== null && ts >= minTs && ts <= maxTs;
    };

    const getXItem = item => isDateAxis
      ? getX(item.date || item.month_str)
      : getX(item.month_key);

    const itemDetailKey = item => isDateAxis
      ? (item.date || item.month_str || String(item.month_key))
      : item.month_key;

    // 构建 SVG
    const svgWrap = document.createElement('div');
    svgWrap.className = 'ratings-chart-svg-wrap';

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('id', ids.svg);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('class', 'ratings-chart-svg');
    svg.setAttribute('role', 'img');
    this.svg = svg;

    // 背景底板
    const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('class', 'chart-bg-rect');
    bgRect.setAttribute('width', width);
    bgRect.setAttribute('height', height);
    bgRect.setAttribute('fill', colors.bg);
    bgRect.setAttribute('rx', '8');
    svg.appendChild(bgRect);

    // 图表标题
    const playerNames = players.map(p => p.player_clean).join('、');
    let chartTitle = this.options.chartTitle || `${this.options.systemName}历史走势 [${playerNames}]`;
    if (mode === 'two-diff' && players.length === 2) {
      chartTitle = `${this.options.systemName} [${players[0].player_clean} vs ${players[1].player_clean}] - 历史分差走势`;
    } else if (mode === 'multi-rank') {
      chartTitle = `${this.options.systemName}排名历史走势 [${playerNames}]`;
    }
    svg.setAttribute('aria-label', chartTitle);

    if (!this.options.hideTitle) {
      const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      titleEl.setAttribute('class', 'chart-title');
      titleEl.setAttribute('x', compact ? margin.left : width / 2);
      titleEl.setAttribute('y', compact ? 22 : 25);
      titleEl.setAttribute('text-anchor', compact ? 'start' : 'middle');
      titleEl.setAttribute('fill', colors.text);
      titleEl.setAttribute('font-size', compact ? '13' : '15.5');
      titleEl.setAttribute('font-weight', '700');
      titleEl.textContent = chartTitle;
      svg.appendChild(titleEl);
    }

    // X 轴刻度与标签
    const xAxisG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    xAxisG.setAttribute('class', 'chart-axis chart-axis-x');

    const xAxisLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    xAxisLine.setAttribute('x1', margin.left);
    xAxisLine.setAttribute('y1', margin.top + plotHeight);
    xAxisLine.setAttribute('x2', margin.left + plotWidth);
    xAxisLine.setAttribute('y2', margin.top + plotHeight);
    xAxisLine.setAttribute('stroke', colors.axis);
    xAxisLine.setAttribute('stroke-width', '1.2');
    xAxisG.appendChild(xAxisLine);

    const xTicksToDraw = isDateAxis
      ? buildDateAxisTicks(minTs, maxTs, this.options.sparseX || compact).map((tk, idx, arr) => ({
          x: margin.left + ((tk.ts - minTs) / Math.max(1, maxTs - minTs)) * plotWidth,
          labelText: tk.label,
          drawGrid: idx > 0 && idx < arr.length - 1
        }))
      : monthKeys.map((mk, idx) => ({
          x: getX(mk),
          labelText: timeLabels[idx],
          drawGrid: idx > 0 && idx < monthKeys.length - 1
        })).filter(t => Boolean(t.labelText));

    let previousX = -Infinity;
    xTicksToDraw.forEach(tk => {
      if (workspace && tk.x - previousX < Math.max(38, tk.labelText.length * 7)) return;
      previousX = tk.x;
      const x = tk.x;
      const tickLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      tickLine.setAttribute('x1', x);
      tickLine.setAttribute('y1', margin.top + plotHeight);
      tickLine.setAttribute('x2', x);
      tickLine.setAttribute('y2', margin.top + plotHeight + 5);
      tickLine.setAttribute('stroke', colors.axis);
      xAxisG.appendChild(tickLine);

      if (this.options.showGrid && tk.drawGrid) {
        const gridV = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        gridV.setAttribute('x1', x);
        gridV.setAttribute('y1', margin.top);
        gridV.setAttribute('x2', x);
        gridV.setAttribute('y2', margin.top + plotHeight);
        gridV.setAttribute('stroke', colors.grid);
        gridV.setAttribute('stroke-dasharray', '2 3');
        xAxisG.appendChild(gridV);
      }

      const labelEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      labelEl.setAttribute('x', x);
      labelEl.setAttribute('y', margin.top + plotHeight + 16);
      labelEl.setAttribute('text-anchor', 'middle');
      labelEl.setAttribute('fill', colors.textMuted);
      labelEl.setAttribute('font-size', '10');
      labelEl.textContent = tk.labelText;
      xAxisG.appendChild(labelEl);
    });
    svg.appendChild(xAxisG);

    // 交互辅助集
    const interactiveData = [];

    // =========================================================================
    // 分支 0：单人-单指标（棋手独立页；公示分或公布排名单幅图）
    // 缺月断线：只连接连续日历月都有有效点的片段，绝不跨缺月连线或补零。
    // =========================================================================
    // 对局日与榜单日并不重合。缩放到只含一种记录时保留该指标，放宽范围后恢复双线。
    let singleMetric = mode === 'single-metric' ? this.options.metric || 'rating' : null;
    if (mode === 'single-dual' && isDateAxis && workspace) {
      const player = players[0];
      const history = player.history || [];
      const snapshots = player.annual_snapshots?.length ? player.annual_snapshots : history;
      const hasScore = history.some(h => inAxis(h) && h.public_rating > 0);
      const hasRank = snapshots.some(h => inAxis(h) && h.rank > 0);
      if (hasScore !== hasRank) singleMetric = hasRank ? 'rank' : 'rating';
    }
    if (singleMetric) {
      const player = players[0];
      const isRank = singleMetric === 'rank';
      const metricColor = isRank ? colors.rankLine : colors.primaryLine;
      const numeric = value => {
        const number = Number(value);
        return Number.isFinite(number) && number > 0 ? number : null;
      };
      const sourceEntries = isDateAxis
        ? ((isRank && player.annual_snapshots && player.annual_snapshots.length)
            ? player.annual_snapshots : (player.history || []))
            .filter(h => inAxis(h) && numeric(isRank ? h.rank : h.public_rating) !== null)
        : [];
      const valueByMonth = new Map();
      if (!isDateAxis) {
        monthKeys.forEach(mk => {
          const entry = (player.history || []).find(h => h.month_key === mk);
          if (!entry) return;
          const value = numeric(isRank ? entry.rank : entry.public_rating);
          if (value !== null) valueByMonth.set(mk, value);
        });
      }

      if (isDateAxis ? sourceEntries.length === 0 : valueByMonth.size === 0) {
        const message = this.options.emptyText
          || (isRank ? '所选范围内暂无排名记录。' : '所选范围内暂无等级分记录。');
        this.container.innerHTML = `<div class="ratings-chart-empty">${escapeXml(message)}</div>`;
        return;
      }

      const values = isDateAxis
        ? sourceEntries.map(h => numeric(isRank ? h.rank : h.public_rating))
        : Array.from(valueByMonth.values());
      let minV = Math.min(...values);
      let maxV = Math.max(...values);
      if (isRank) {
        minV = Math.max(1, minV - 2);
        maxV = maxV + 2;
        if (maxV - minV < 4) maxV = minV + 4;
      } else {
        const pad = Math.max(10, (maxV - minV) * 0.15);
        minV = Math.floor(minV - pad);
        maxV = Math.ceil(maxV + pad);
        if (maxV - minV < 1) { minV -= 20; maxV += 20; }
      }

      const ticks = buildNiceLinearTicks(minV, maxV);
      minV = isRank ? Math.max(1, ticks[0]) : ticks[0];
      maxV = ticks.at(-1);

      // 排名数字越小位置越高：倒置映射。
      const getY = value => {
        const ratio = (Number(value) - minV) / (maxV - minV);
        return isRank ? margin.top + ratio * plotHeight : margin.top + plotHeight - ratio * plotHeight;
      };

      if (!compact && !compactArchive) {
        const axisLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        axisLabel.setAttribute('class', 'chart-axis-label');
        axisLabel.setAttribute('x', margin.left);
        axisLabel.setAttribute('y', margin.top - 30);
        axisLabel.setAttribute('text-anchor', 'start');
        axisLabel.setAttribute('fill', metricColor);
        axisLabel.setAttribute('font-size', '11');
        axisLabel.setAttribute('font-weight', '600');
        axisLabel.textContent = this.options.axisLabel || (isRank ? '排名' : '等级分');
        svg.appendChild(axisLabel);
      }

      for (const tickValue of ticks) {
        if (isRank && (tickValue < 1 || !Number.isInteger(tickValue))) continue;
        const y = getY(tickValue);
        if (this.options.showGrid) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', margin.left);
          line.setAttribute('y1', y);
          line.setAttribute('x2', margin.left + plotWidth);
          line.setAttribute('y2', y);
          line.setAttribute('stroke', colors.grid);
          svg.appendChild(line);
        }
        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('class', 'chart-y-tick');
        txt.setAttribute('x', margin.left - 8);
        txt.setAttribute('y', y + 3);
        txt.setAttribute('text-anchor', 'end');
        txt.setAttribute('fill', metricColor);
        txt.setAttribute('font-size', '10');
        txt.textContent = isRank && !workspace ? `第 ${tickValue} 名` : String(tickValue);
        svg.appendChild(txt);
      }

      // 按连续月份切分线段：缺月处断开（连续日期轴按有效对局日依次连线）。
      const segments = [];
      let current = [];
      if (isDateAxis) {
        sourceEntries.forEach(entry => {
          const val = numeric(isRank ? entry.rank : entry.public_rating);
          if (val === null) return;
          current.push({
            x: getXItem(entry),
            y: getY(val),
            month_key: entry.month_key,
            date: entry.date || entry.month_str,
            value: val
          });
        });
        if (current.length) segments.push(current);
      } else {
        monthKeys.forEach(mk => {
          if (!valueByMonth.has(mk)) {
            if (current.length) { segments.push(current); current = []; }
            return;
          }
          if (current.length && monthGap(current.at(-1).month_key, mk) !== 1) {
            segments.push(current);
            current = [];
          }
          current.push({ x: getX(mk), y: getY(valueByMonth.get(mk)), month_key: mk, value: valueByMonth.get(mk) });
        });
        if (current.length) segments.push(current);
      }

      segments.forEach(segment => {
        if (segment.length < 2) return;
        const pathD = useSmooth && segment.length > 2
          ? buildSplinePath(segment, isRank)
          : segment.map((point, index) =>
            `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        line.setAttribute('class', 'chart-line chart-line-metric');
        line.setAttribute('data-player', player.player_clean);
        line.setAttribute('d', pathD);
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke', metricColor);
        if (isRank && this.options.workspace) line.setAttribute('stroke-dasharray', '6 4');
        line.setAttribute('stroke-width', this.options.lineWidth);
        line.setAttribute('stroke-linejoin', 'round');
        svg.appendChild(line);
      });

      const validCount = isDateAxis ? sourceEntries.length : valueByMonth.size;
      const edgeMonths = new Set();
      segments.forEach(segment => {
        if (!segment.length) return;
        edgeMonths.add(segment[0].date || segment[0].month_key);
        edgeMonths.add(segment[segment.length - 1].date || segment[segment.length - 1].month_key);
      });

      const dotStrokeW = effPtSize <= 3 ? '0.9' : '1.4';
      const labelCandidates = [];
      const flatPoints = [];
      segments.forEach(segment => segment.forEach(pt => flatPoints.push(pt)));
      const flatVals = flatPoints.map(pt => pt.value);
      const minPointValue = Math.min(...flatVals);
      const maxPointValue = Math.max(...flatVals);

      flatPoints.forEach((point, idx) => {
        const isMinMax = point.value === minPointValue || point.value === maxPointValue;
        const isEdge = edgeMonths.has(point.date || point.month_key);
        if (showPoints && shouldDrawPointDot(idx, flatPoints, isMinMax || isEdge)) {
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('class', 'chart-point');
          dot.setAttribute('data-player', player.player_clean);
          dot.setAttribute('cx', point.x);
          dot.setAttribute('cy', point.y);
          dot.setAttribute('r', effPtSize);
          dot.setAttribute('fill', metricColor);
          dot.setAttribute('stroke', colors.bg);
          dot.setAttribute('stroke-width', dotStrokeW);
          svg.appendChild(dot);
        }

        if (labelMode !== 'none') {
          const isEdge = edgeMonths.has(point.date || point.month_key);
          let show;
          if (labelMode === 'all') {
            show = validCount <= 18
              ? isEdge || idx % 2 === 0 || shouldDisplayLabel(idx, flatVals, flatVals.length, isRank)
              : (isEdge || shouldDisplayLabel(idx, flatVals, flatVals.length, isRank));
          } else {
            show = labelWanted(labelMode, {
              isEndpoint: isEdge,
              isExtreme: isMinMax,
              index: idx,
              values: flatVals,
              total: flatVals.length,
              isRank
            });
          }
          if (show) {
            labelCandidates.push({
              x: point.x,
              anchorY: point.y,
              text: isRank ? String(point.value) : point.value.toFixed(1),
              color: metricColor,
              preferAbove: !isRank,
              priority: isEdge ? 4 : (isMinMax ? 3 : 1),
              offset: Math.max(compactArchive ? 12 : 7, effPtSize + 4)
            });
          }
        }
      });

      if (labelCandidates.length > 0) {
        placePointLabels(svg, labelCandidates, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: compactArchive ? 10 : 8.5,
          leaderColor: metricColor
        });
      }

      if (isDateAxis) {
        flatPoints.forEach(pt => {
          interactiveData.push({
            month_key: pt.month_key,
            date: pt.date,
            x: pt.x,
            points: [{ x: pt.x, y: pt.y, color: metricColor, rank: isRank }],
            details: [
              { label: player.player_clean, value: isRank ? `第 ${pt.value} 名` : `${pt.value.toFixed(1)}分`, color: metricColor },
              { label: '来源', value: isRank ? '年度/实时榜单' : 'GoRatings 对局日', color: colors.textMuted }
            ]
          });
        });
      } else {
        monthKeys.forEach(mk => {
          const x = getX(mk);
          const hasValue = valueByMonth.has(mk);
          const state = (this.data.monthStates || {})[mk];
          const value = valueByMonth.get(mk);
          interactiveData.push({
            month_key: mk,
            x,
            points: hasValue ? [{ x, y: getY(value), color: metricColor }] : [],
            empty: !hasValue,
            details: hasValue
              ? [
                { label: player.player_clean, value: isRank ? `第 ${value} 名` : `${value.toFixed(1)}分`, color: metricColor },
                { label: '状态', value: (state && state.label) || '正常', color: colors.textMuted }
              ]
              : [{ label: '该月', value: (state && state.label) || '无有效记录', color: colors.textMuted }]
          });
        });
      }

      const desc = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
      desc.textContent = `${chartTitle}；有效月份 ${validCount} 个。`;
      svg.appendChild(desc);

      // 夺冠里程碑标注：按月或对局日吸附到曲线点，并在 Tooltip 中追加赛事。
      const annotations = Array.isArray(this.options.annotations) ? this.options.annotations : [];
      if (!isRank && annotations.length && interactiveData.length) {
        const annotG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        annotG.setAttribute('class', 'chart-annotations');
        const gold = colors.award;
        annotations.forEach(item => {
          const rawDate = String(item.date || '');
          const mk = Number(item.month_key) || (rawDate.length >= 7 ? Number(rawDate.slice(0, 7).replace('-', '')) : 0);
          if (!mk && !rawDate) return;
          let target = null;
          if (isDateAxis && rawDate) {
            target = interactiveData.find(d => d.date && d.date >= rawDate) || null;
            if (!target && mk) target = interactiveData.find(d => d.month_key === mk) || null;
          } else if (mk) {
            target = interactiveData.find(d => d.month_key === mk) || null;
          }
          if (!target) return;
          const pt = target.points && target.points[0];
          const ax = pt ? pt.x : target.x;
          const ay = pt ? pt.y : (margin.top + 14);
          const vline = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          vline.setAttribute('x1', ax);
          vline.setAttribute('x2', ax);
          vline.setAttribute('y1', margin.top + 4);
          vline.setAttribute('y2', margin.top + plotHeight);
          vline.setAttribute('stroke', gold);
          vline.setAttribute('stroke-width', '1');
          vline.setAttribute('stroke-dasharray', '2 3');
          vline.setAttribute('opacity', '0.55');
          annotG.appendChild(vline);

          const marker = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          const my = Math.max(margin.top + 8, ay - 9);
          marker.setAttribute('d', `M ${ax} ${my - 5} L ${ax + 4.5} ${my} L ${ax} ${my + 5} L ${ax - 4.5} ${my} Z`);
          marker.setAttribute('fill', gold);
          marker.setAttribute('stroke', colors.bg);
          marker.setAttribute('stroke-width', '1');
          annotG.appendChild(marker);

          target.details.push({
            label: '夺冠',
            value: item.label || '',
            color: gold,
          });
        });
        if (annotG.children.length) svg.appendChild(annotG);
      }

    } else if (mode === 'two-diff') {
      const p1 = players[0];
      const p2 = players[1];

      const diffPoints = [];
      if (isDateAxis && Array.isArray(this.data.diff_series)) {
        this.data.diff_series.forEach(d => {
          if (!inAxis(d)) return;
          if (d.diff !== undefined && d.diff !== null && d.p1_rating !== undefined && d.p2_rating !== undefined) {
            diffPoints.push({
              month_key: d.month_key,
              date: d.date || d.month_str,
              diff: d.diff,
              r1: d.p1_rating,
              r2: d.p2_rating
            });
          }
        });
      } else {
        const p1Map = new Map((p1.history || []).map(h => [itemDetailKey(h), h]));
        const p2Map = new Map((p2.history || []).map(h => [itemDetailKey(h), h]));

        if (isDateAxis) {
          p1Map.forEach((h1, key) => {
            const h2 = p2Map.get(key);
            if (!h2 || !inAxis(h1)) return;
            const r1 = h1.public_rating;
            const r2 = h2.public_rating;
            if (r1 !== undefined && r1 !== null && r2 !== undefined && r2 !== null) {
              diffPoints.push({
                month_key: h1.month_key,
                date: h1.date || h1.month_str,
                diff: Math.round((r1 - r2) * 10) / 10,
                r1,
                r2
              });
            }
          });
          diffPoints.sort((a, b) => String(a.date || a.month_key).localeCompare(String(b.date || b.month_key)));
        } else {
          monthKeys.forEach(mk => {
            const h1 = p1Map.get(mk);
            const h2 = p2Map.get(mk);
            const r1 = h1 ? h1.public_rating : undefined;
            const r2 = h2 ? h2.public_rating : undefined;
            if (r1 !== undefined && r1 !== null && r2 !== undefined && r2 !== null) {
              diffPoints.push({
                month_key: mk,
                diff: Math.round((r1 - r2) * 10) / 10,
                r1,
                r2
              });
            }
          });
        }
      }

      if (diffPoints.length === 0) {
        this.container.innerHTML = `<div class="ratings-chart-empty">选定时间范围内两位棋手没有${isDateAxis ? '共同时间段' : '共同月份'}的等级分记录。</div>`;
        return;
      }

      const diffs = diffPoints.map(p => p.diff);
      const diffTicks = symmetricTicks(Math.max(...diffs.map(Math.abs), 20));
      const maxAbsDiff = diffTicks.at(-1);

      const getY = (diffVal) => {
        const ratio = (diffVal - (-maxAbsDiff)) / (maxAbsDiff * 2);
        return margin.top + plotHeight - ratio * plotHeight;
      };


      // Y 轴刻度与横向网格
      for (const val of diffTicks) {
        const y = getY(val);

        if (this.options.showGrid) {
          const gridLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          gridLine.setAttribute('x1', margin.left);
          gridLine.setAttribute('y1', y);
          gridLine.setAttribute('x2', margin.left + plotWidth);
          gridLine.setAttribute('y2', y);
          gridLine.setAttribute('stroke', val === 0 ? colors.zeroLine : colors.grid);
          gridLine.setAttribute('stroke-width', val === 0 ? '1.5' : '1');
          if (val === 0) gridLine.setAttribute('stroke-dasharray', '4 3');
          svg.appendChild(gridLine);
        }

        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('x', margin.left - 8);
        label.setAttribute('y', y + 3);
        label.setAttribute('text-anchor', 'end');
        label.setAttribute('fill', colors.textMuted);
        label.setAttribute('font-size', '10');
        label.textContent = val > 0 ? `+${val}` : String(val);
        svg.appendChild(label);
      }

      // 分差线保留零基线，不在曲线下填色。
      const pts = diffPoints.map(p => ({ x: getXItem(p), y: getY(p.diff), month_key: p.month_key, p }));

      const pathD = seriesSegments(pts)
        .map(segment => pathForPoints(segment, useSmooth)).join(' ');
      const diffLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      diffLine.setAttribute('class', 'chart-line chart-diff-line');
      diffLine.setAttribute('data-player', '分差曲线');
      diffLine.setAttribute('d', pathD);
      diffLine.setAttribute('fill', 'none');
      diffLine.setAttribute('stroke', colors.text);
      diffLine.setAttribute('stroke-width', this.options.lineWidth);
      svg.appendChild(diffLine);

      // 数据点与防重叠数值标注
      const diffVals = pts.map(pt => pt.p.diff);
      const extremes = extremeIndexes(diffVals);
      const dotStrokeW = effPtSize <= 3 ? '0.9' : '1.4';
      const labelCandidates = [];

      pts.forEach((p, idx) => {
        const isEndpoint = idx === 0 || idx === pts.length - 1;
        const isExtreme = isEndpoint || extremes.has(idx);
        if (showPoints && shouldDrawPointDot(idx, pts, isExtreme)) {
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('class', 'chart-point');
          dot.setAttribute('data-player', '分差曲线');
          dot.setAttribute('cx', p.x);
          dot.setAttribute('cy', p.y);
          dot.setAttribute('r', effPtSize);
          dot.setAttribute('fill', p.p.diff >= 0 ? colors.up : colors.down);
          dot.setAttribute('stroke', colors.bg);
          dot.setAttribute('stroke-width', dotStrokeW);
          svg.appendChild(dot);
        }

        if (labelMode !== 'none' && labelWanted(labelMode, {
          isEndpoint, isExtreme, index: idx, values: diffVals, total: pts.length
        })) {
          labelCandidates.push({
            x: p.x,
            anchorY: p.y,
            text: p.p.diff > 0 ? `+${p.p.diff}` : String(p.p.diff),
            color: p.p.diff >= 0 ? colors.up : colors.down,
            preferAbove: p.p.diff >= 0,
            priority: isEndpoint ? 4 : (isExtreme ? 3 : 1),
            offset: Math.max(7, effPtSize + 4)
          });
        }

        interactiveData.push({
          month_key: p.p.month_key,
          date: p.p.date || null,
          x: p.x,
          points: [{ x: p.x, y: p.y, color: p.p.diff >= 0 ? colors.up : colors.down }],
          details: [
            { label: p1.player_clean, value: `${p.p.r1.toFixed(1)}分`, color: colors.up },
            { label: p2.player_clean, value: `${p.p.r2.toFixed(1)}分`, color: colors.down },
            {
              label: '分差 (' + p1.player_clean + ' - ' + p2.player_clean + ')',
              value: (p.p.diff > 0 ? `+${p.p.diff} (${p1.player_clean}领先)` : (p.p.diff < 0 ? `${p.p.diff} (${p2.player_clean}领先)` : '持平 0.0')),
              color: p.p.diff >= 0 ? colors.up : colors.down
            }
          ]
        });
      });

      if (labelCandidates.length > 0) {
        placePointLabels(svg, labelCandidates, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 8.5,
          leaderColor: colors.textMuted
        });
      }

      // 图例
      this._renderLegend(svg, [
        { label: `${p1.player_clean} 领先`, color: colors.up },
        { label: `${p2.player_clean} 领先`, color: colors.down },
        { label: '分差', color: colors.text }
      ], width, margin, colors);

    } else if (mode === 'single-dual') {
      // =========================================================================
      // 分支 2：单人-独立双线（等级分 Y1，排名 Y2 倒置）
      // =========================================================================
      const player = players[0];
      const validHistory = (player.history || []).filter(h => inAxis(h) && h.public_rating !== null && h.public_rating > 0);
      const rankSource = (isDateAxis && Array.isArray(player.annual_snapshots) && player.annual_snapshots.length > 0)
        ? player.annual_snapshots
        : player.history || [];
      const validRankHistory = rankSource.filter(h => inAxis(h) && h.rank > 0);

      if (validHistory.length === 0) {
        this.container.innerHTML = '<div class="ratings-chart-empty">该棋手在选定时间范围内没有有效等级分记录。</div>';
        return;
      }

      const ratings = validHistory.map(h => h.public_rating);
      const ranks = validRankHistory.map(h => h.rank);

      const ratingTicks = ratingAxisTicks(ratings);
      const minR = ratingTicks[0];
      const maxR = ratingTicks.at(-1);
      const rankTicks = buildNiceRankTicks(Math.max(1, ...ranks), Math.min(...ranks));
      const maxRank = rankTicks.at(-1);

      const getY1 = (rVal) => {
        const ratio = (rVal - minR) / (maxR - minR);
        return margin.top + plotHeight - ratio * plotHeight;
      };

      // Y2 排名倒置，名次越靠前位置越高。
      const getY2 = (rankVal) => {
        const ratio = (rankVal - rankTicks[0]) / (maxRank - rankTicks[0]);
        return margin.top + (0.04 + ratio * 0.96) * plotHeight;
      };

      // 绘制 Y1 轴标签（等级分）
      const y1Title = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      y1Title.setAttribute('class', 'chart-axis-label');
      y1Title.setAttribute('x', margin.left);
      y1Title.setAttribute('y', margin.top - 12);
      y1Title.setAttribute('text-anchor', 'start');
      y1Title.setAttribute('fill', colors.primaryLine);
      y1Title.setAttribute('font-size', '11');
      y1Title.setAttribute('font-weight', '600');
      y1Title.textContent = this.options.workspace ? '━ 等级分' : '等级分';
      svg.appendChild(y1Title);

      const y2Title = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      y2Title.setAttribute('class', 'chart-axis-label');
      y2Title.setAttribute('x', margin.left + plotWidth);
      y2Title.setAttribute('y', margin.top - 12);
      y2Title.setAttribute('text-anchor', 'end');
      y2Title.setAttribute('fill', colors.rankLine);
      y2Title.setAttribute('font-size', '11');
      y2Title.setAttribute('font-weight', '600');
      y2Title.textContent = (this.options.workspace ? '┄ ' : '') + (isDateAxis ? '榜单排名' : '当月排名');
      svg.appendChild(y2Title);

      for (const val of ratingTicks) {
        const y = getY1(val);

        if (this.options.showGrid) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', margin.left);
          line.setAttribute('y1', y);
          line.setAttribute('x2', margin.left + plotWidth);
          line.setAttribute('y2', y);
          line.setAttribute('stroke', colors.grid);
          svg.appendChild(line);
        }

        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('x', margin.left - 8);
        txt.setAttribute('y', y + 3);
        txt.setAttribute('text-anchor', 'end');
        txt.setAttribute('fill', colors.primaryLine);
        txt.setAttribute('font-size', '10');
        txt.textContent = val;
        svg.appendChild(txt);
      }

      // Y2 轴刻度
      for (const rVal of rankTicks) {
        const y = getY2(rVal);

        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('x', margin.left + plotWidth + 8);
        txt.setAttribute('y', y + 3);
        txt.setAttribute('text-anchor', 'start');
        txt.setAttribute('fill', colors.rankLine);
        txt.setAttribute('font-size', '10');
        txt.textContent = workspace ? String(rVal) : `第 ${rVal} 名`;
        svg.appendChild(txt);
      }

      // 绘制等级分曲线（月度轴缺月断线；日期轴逐局连续）
      const pts1 = validHistory.map(h => ({ x: getXItem(h), y: getY1(h.public_rating), h }));
      this._drawSingleRatingLine(svg, seriesSegments(pts1), player, colors, useSmooth);

      // 绘制排名曲线 (方块点线)
      const pts2 = validRankHistory.map(h => ({ x: getXItem(h), y: getY2(h.rank), h }));
      const rankSegments = seriesSegments(pts2);
      rankSegments.forEach(segment => {
        const pathD = pathForPoints(segment, useSmooth, true);
        if (!pathD) return;
        const lineEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        lineEl.setAttribute('class', 'chart-line chart-line-rank');
        lineEl.setAttribute('data-player', player.player_clean);
        lineEl.setAttribute('d', pathD);
        lineEl.setAttribute('fill', 'none');
        lineEl.setAttribute('stroke', colors.rankLine);
        lineEl.setAttribute('stroke-width', Math.max(1, this.options.lineWidth - 0.5));
        lineEl.setAttribute('stroke-opacity', '0.72');
        lineEl.setAttribute('stroke-dasharray', '4 3');
        svg.appendChild(lineEl);
      });

      // 绘制数据点与防重叠数值标签
      const dotStrokeW = effPtSize <= 3 ? '0.9' : '1.3';
      const labelCandidates = [];
      const ratingExtremes = extremeIndexes(ratings);
      const rankExtremes = extremeIndexes(ranks);

      pts1.forEach((p, idx) => {
        const isEndpoint = idx === 0 || idx === pts1.length - 1;
        const isExtreme = isEndpoint || ratingExtremes.has(idx);
        if (showPoints && shouldDrawPointDot(idx, pts1, isExtreme)) {
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('class', 'chart-point');
          dot.setAttribute('data-player', player.player_clean);
          dot.setAttribute('cx', p.x);
          dot.setAttribute('cy', p.y);
          dot.setAttribute('r', effPtSize);
          dot.setAttribute('fill', colors.primaryLine);
          dot.setAttribute('stroke', colors.bg);
          dot.setAttribute('stroke-width', dotStrokeW);
          svg.appendChild(dot);
        }

        if (labelMode !== 'none' && labelWanted(labelMode, {
          isEndpoint, isExtreme, index: idx, values: ratings, total: pts1.length
        })) {
          labelCandidates.push({
            x: p.x,
            anchorY: p.y,
            text: p.h.public_rating.toFixed(1),
            color: colors.primaryLine,
            preferAbove: true,
            priority: isEndpoint ? 4 : (isExtreme ? 3 : 1),
            offset: Math.max(10, effPtSize + 6)
          });
        }
      });

      const sqSize = Math.max(1.8, effPtSize - 0.8);
      pts2.forEach((p, idx) => {
        const isEndpoint = idx === 0 || idx === pts2.length - 1;
        const isExtreme = isEndpoint || rankExtremes.has(idx);
        if (showPoints && shouldDrawPointDot(idx, pts2, isExtreme)) {
          const sq = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          sq.setAttribute('class', 'chart-point');
          sq.setAttribute('data-player', player.player_clean);
          sq.setAttribute('x', p.x - sqSize);
          sq.setAttribute('y', p.y - sqSize);
          sq.setAttribute('width', sqSize * 2);
          sq.setAttribute('height', sqSize * 2);
          sq.setAttribute('fill', colors.rankLine);
          sq.setAttribute('stroke', colors.bg);
          sq.setAttribute('stroke-width', dotStrokeW);
          svg.appendChild(sq);
        }

        const repeatsRank = idx > 0 && p.h.rank === pts2[idx - 1].h.rank;
        if (!repeatsRank && labelMode !== 'none' && labelWanted(labelMode, {
          isEndpoint, isExtreme, index: idx, values: ranks, total: pts2.length, isRank: true
        })) {
          labelCandidates.push({
            x: p.x,
            anchorY: p.y,
            text: String(p.h.rank),
            color: colors.rankLine,
            preferAbove: false,
            priority: isEndpoint ? 3.5 : (isExtreme ? 2.5 : 0.8),
            offset: Math.max(11, effPtSize + 6)
          });
        }
      });

      if (labelCandidates.length > 0) {
        placePointLabels(svg, labelCandidates, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 8.5,
          leaderColor: colors.textMuted
        });
      }

      const rankByKey = new Map(validRankHistory.map(h => [itemDetailKey(h), h]));
      validHistory.forEach(h => {
        const x = getXItem(h);
        const y1 = getY1(h.public_rating);
        const rankEntry = rankByKey.get(itemDetailKey(h));
        const rankVal = rankEntry ? rankEntry.rank : null;
        const y2 = rankVal ? getY2(rankVal) : null;
        const ptsList = [{ x, y: y1, color: colors.primaryLine }];
        if (y2 !== null) ptsList.push({ x, y: y2, color: colors.rankLine, rank: true });

        interactiveData.push({
          month_key: h.month_key,
          date: h.date || null,
          x,
          points: ptsList,
          details: [
            { label: '棋手', value: player.player_clean, color: colors.primaryLine },
            { label: '等级分', value: `${h.public_rating.toFixed(1)}分`, color: colors.primaryLine },
            { label: isDateAxis ? '榜单排名' : '当月排名', value: rankVal ? `第 ${rankVal} 名` : '-', color: colors.rankLine },
            { label: '分值变动', value: h.rating_change || '-', color: colors.textMuted },
            { label: '排名变动', value: (rankEntry && rankEntry.rank_change) || h.rank_change || '-', color: colors.textMuted }
          ]
        });
      });
      const scoreKeys = new Set(validHistory.map(itemDetailKey));
      for (const {x, y, h} of pts2) {
        if (scoreKeys.has(itemDetailKey(h))) continue;
        interactiveData.push({x, date: h.date || null, month_key: h.month_key,
          points: [{x, y, color: colors.rankLine, rank: true}],
          details: [{label: '排名', value: `第 ${h.rank} 名`, color: colors.rankLine}]});
      }

      this._renderLegend(svg, [
        { label: '等级分', color: colors.primaryLine },
        { label: isDateAxis ? '榜单排名' : '当月排名', color: colors.rankLine }
      ], width, margin, colors);

    } else if (mode === 'single-circle') {
      // =========================================================================
      // 分支 3：单人-点圈标注（点圈内/旁嵌名次）
      // =========================================================================
      const player = players[0];
      const validHistory = (player.history || []).filter(h => inAxis(h) && h.public_rating !== null && h.public_rating > 0);

      if (validHistory.length === 0) {
        this.container.innerHTML = '<div class="ratings-chart-empty">该棋手在选定时间范围内没有有效记录。</div>';
        return;
      }

      const ratings = validHistory.map(h => h.public_rating);
      const ratingTicks = ratingAxisTicks(ratings);
      const minR = ratingTicks[0];
      const maxR = ratingTicks.at(-1);

      const getY = (rVal) => {
        const ratio = (rVal - minR) / (maxR - minR);
        return margin.top + plotHeight - ratio * plotHeight;
      };

      // Y 轴刻度
      for (const val of ratingTicks) {
        const y = getY(val);

        if (this.options.showGrid) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', margin.left);
          line.setAttribute('y1', y);
          line.setAttribute('x2', margin.left + plotWidth);
          line.setAttribute('y2', y);
          line.setAttribute('stroke', colors.grid);
          svg.appendChild(line);
        }

        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('x', margin.left - 8);
        txt.setAttribute('y', y + 3);
        txt.setAttribute('text-anchor', 'end');
        txt.setAttribute('fill', colors.primaryLine);
        txt.setAttribute('font-size', '10');
        txt.textContent = val;
        svg.appendChild(txt);
      }

      const pts = validHistory.map(h => ({ x: getXItem(h), y: getY(h.public_rating), h }));
      this._drawSingleRatingLine(svg, seriesSegments(pts), player, colors, useSmooth);

      const avgStepX = pts.length > 1 ? plotWidth / (pts.length - 1) : plotWidth;
      const circleR = Math.min(11, Math.max(8.5, effPtSize * 1.65));
      const smallDotR = Math.max(2.2, Math.min(3.5, effPtSize));
      const rankedCircleIndices = new Set();

      if (avgStepX >= 20) {
        pts.forEach((_, idx) => rankedCircleIndices.add(idx));
      } else {
        const minSpacing = 26;
        const maxR = Math.max(...ratings);
        const minR2 = Math.min(...ratings);
        const rankValues = pts.map(pt => pt.h.rank).filter(r => r !== null && r !== undefined);
        const bestRank = rankValues.length ? Math.min(...rankValues) : null;

        rankedCircleIndices.add(0);
        rankedCircleIndices.add(pts.length - 1);
        pts.forEach((p, idx) => {
          if (p.h.public_rating === maxR || p.h.public_rating === minR2 || (bestRank !== null && p.h.rank === bestRank)) {
            const tooCloseEdge = (idx > 0 && Math.abs(p.x - pts[0].x) < 18) ||
              (idx < pts.length - 1 && Math.abs(p.x - pts[pts.length - 1].x) < 18);
            if (!tooCloseEdge) rankedCircleIndices.add(idx);
          }
        });

        let lastX = -Infinity;
        pts.forEach((p, idx) => {
          if (rankedCircleIndices.has(idx)) {
            lastX = p.x;
            return;
          }
          const nearEnd = Math.abs(p.x - pts[pts.length - 1].x) < minSpacing * 0.85;
          if (!nearEnd && Math.abs(p.x - lastX) >= minSpacing) {
            rankedCircleIndices.add(idx);
            lastX = p.x;
          }
        });
      }

      const extremes = extremeIndexes(ratings);
      const labelCandidates = [];

      pts.forEach((p, idx) => {
        const isEndpoint = idx === 0 || idx === pts.length - 1;
        const isExtreme = isEndpoint || extremes.has(idx);
        const drawPoint = shouldDrawPointDot(idx, pts, isExtreme);
        const showsRepeatedRank = idx > 0 && p.h.rank === pts[idx - 1].h.rank &&
          this.options.showPoints !== true && originalMaxPts > 60;
        const showCircle = drawPoint && rankedCircleIndices.has(idx) && !showsRepeatedRank;
        if (showPoints && drawPoint) {
          const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('class', showCircle ? 'chart-point chart-point-circle' : 'chart-point');
          circle.setAttribute('data-player', player.player_clean);
          circle.setAttribute('cx', p.x);
          circle.setAttribute('cy', p.y);
          circle.setAttribute('r', showCircle ? circleR : smallDotR);
          circle.setAttribute('fill', colors.primaryLine);
          circle.setAttribute('stroke', colors.bg);
          circle.setAttribute('stroke-width', showCircle ? '1.5' : '0.9');
          svg.appendChild(circle);

          if (showCircle && p.h.rank !== null && p.h.rank !== undefined) {
            const rankText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            rankText.setAttribute('class', 'chart-dot-rank');
            rankText.setAttribute('x', p.x);
            rankText.setAttribute('y', p.y + 3.5);
            rankText.setAttribute('text-anchor', 'middle');
            rankText.setAttribute('fill', colors.onAccent);
            rankText.setAttribute('font-size', p.h.rank > 99 ? '7.5' : (p.h.rank > 9 ? '8.5' : '9.5'));
            rankText.setAttribute('font-weight', '700');
            rankText.textContent = p.h.rank;
            svg.appendChild(rankText);
          }
        }

        if (labelMode !== 'none' && labelWanted(labelMode, {
          isEndpoint, isExtreme, index: idx, values: ratings, total: pts.length
        })) {
          labelCandidates.push({
            x: p.x,
            anchorY: p.y,
            text: p.h.public_rating.toFixed(1),
            color: colors.primaryLine,
            preferAbove: true,
            priority: isEndpoint ? 4 : (isExtreme ? 3 : (showCircle ? 2 : 1)),
            offset: (showCircle ? circleR : smallDotR) + 5
          });
        }

        interactiveData.push({
          month_key: p.h.month_key,
          date: p.h.date || null,
          x: p.x,
          points: [{ x: p.x, y: p.y, color: colors.primaryLine }],
          details: [
            { label: '棋手', value: player.player_clean, color: colors.primaryLine },
            { label: '等级分', value: `${p.h.public_rating.toFixed(1)}分`, color: colors.primaryLine },
            { label: isDateAxis ? '榜单排名' : '当月排名', value: p.h.rank ? `第 ${p.h.rank} 名` : '-', color: colors.primaryLine },
            { label: '分值变动', value: p.h.rating_change || '-', color: colors.textMuted }
          ]
        });
      });

      if (labelCandidates.length > 0) {
        placePointLabels(svg, labelCandidates, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 8.5,
          leaderColor: colors.primaryLine
        });
      }

      this._renderLegend(svg, [
        { label: isDateAxis ? '圈内数字 = 榜单排名' : '圈内数字 = 当月排名', color: colors.primaryLine }
      ], width, margin, colors);

    } else if (mode === 'multi-rating') {
      // =========================================================================
      // 分支 4：多人-对比等级分 (多折线重叠)
      // =========================================================================
      let allRatings = [];
      players.forEach(p => {
        (p.history || []).forEach(h => {
          if (inAxis(h) && h.public_rating !== null && h.public_rating > 0) {
            allRatings.push(h.public_rating);
          }
        });
      });

      if (allRatings.length === 0) {
        this.container.innerHTML = '<div class="ratings-chart-empty">选定棋手在时间范围内无有效等级分。</div>';
        return;
      }

      const ratingTicks = ratingAxisTicks(allRatings);
      const minR = ratingTicks[0];
      const maxR = ratingTicks.at(-1);

      const getY = (rVal) => {
        const ratio = (rVal - minR) / (maxR - minR);
        return margin.top + plotHeight - ratio * plotHeight;
      };

      // Y 轴刻度
      for (const val of ratingTicks) {
        const y = getY(val);

        if (this.options.showGrid) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', margin.left);
          line.setAttribute('y1', y);
          line.setAttribute('x2', margin.left + plotWidth);
          line.setAttribute('y2', y);
          line.setAttribute('stroke', colors.grid);
          svg.appendChild(line);
        }

        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('x', margin.left - 8);
        txt.setAttribute('y', y + 3);
        txt.setAttribute('text-anchor', 'end');
        txt.setAttribute('fill', colors.textMuted);
        txt.setAttribute('font-size', '10');
        txt.textContent = val;
        svg.appendChild(txt);
      }

      const legendItems = [];
      const emptyNotes = [];
      const monthDetailMap = new Map();
      const labelCandidates = [];
      const endLabels = [];
      const dotStrokeW = effPtSize <= 3 ? '0.8' : '1.2';

      // 图例基于全部棋手（含已隐藏），空系列不入图例，只在图下说明。
      allPlayers.forEach(player => {
        const key = playerColorKey(player);
        const color = colorMap.get(key) || PALETTE[0];
        const pHistory = (player.history || []).filter(h => inAxis(h) && h.public_rating !== null && h.public_rating > 0);
        if (pHistory.length === 0) {
          emptyNotes.push(`${player.player_clean}：所选范围内无有效等级分记录`);
          return;
        }
        legendItems.push({label: player.player_clean, color, key, dash: dashes.get(key), hidden: this._hiddenSeries.has(key)});
      });
      notes.push(...emptyNotes);

      players.forEach((player, pIdx) => {
        const key = playerColorKey(player);
        const color = colorMap.get(key) || PALETTE[pIdx % PALETTE.length];
        const pHistory = (player.history || []).filter(h => inAxis(h) && h.public_rating !== null && h.public_rating > 0);
        if (pHistory.length === 0) return;

        const pts = pHistory.map(h => ({ x: getXItem(h), y: getY(h.public_rating), h }));
        const segments = seriesSegments(pts);
        segments.forEach(segment => {
          const pathD = pathForPoints(segment, useSmooth);
          if (!pathD) return;
          const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          pathEl.setAttribute('class', 'chart-line');
          pathEl.setAttribute('data-player', player.player_clean);
          pathEl.setAttribute('data-player-key', key);
          pathEl.setAttribute('d', pathD);
          pathEl.setAttribute('fill', 'none');
          pathEl.setAttribute('stroke', color);
          if (dashes.get(key)) pathEl.setAttribute('stroke-dasharray', dashes.get(key));
          pathEl.setAttribute('stroke-width', this.options.lineWidth);
          svg.appendChild(pathEl);
        });

        const pRatings = pts.map(pt => pt.h.public_rating);
        const extremes = extremeIndexes(pRatings);

        pts.forEach((p, idx) => {
          const isEndpoint = idx === 0 || idx === pts.length - 1;
          const pointIsExtreme = extremes.has(idx);
          const isExtreme = isEndpoint || pointIsExtreme;
          if (showPoints && shouldDrawPointDot(idx, pts, isExtreme)) {
            const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            dot.setAttribute('class', 'chart-point');
            dot.setAttribute('data-player', player.player_clean);
            dot.setAttribute('data-player-key', key);
            dot.setAttribute('cx', p.x);
            dot.setAttribute('cy', p.y);
            dot.setAttribute('r', effPtSize);
            dot.setAttribute('fill', color);
            dot.setAttribute('stroke', colors.bg);
            dot.setAttribute('stroke-width', dotStrokeW);
            svg.appendChild(dot);
          }

          const wantAllLabels = labelMode === 'all' && shouldDisplayLabel(idx, pRatings, pts.length);
          const wantExtremeLabel = labelMode === 'extreme' && pointIsExtreme && !isEndpoint;
          if (wantAllLabels || wantExtremeLabel) {
            labelCandidates.push({
              x: p.x,
              anchorY: p.y,
              text: p.h.public_rating.toFixed(1),
              color,
              preferAbove: pIdx % 2 === 0,
              priority: isEndpoint ? 4 : (pointIsExtreme ? 3 : 1),
              offset: Math.max(6, effPtSize + 4)
            });
          }

          if ((labelMode === 'endpoint' || labelMode === 'extreme') && idx === pts.length - 1) {
            endLabels.push({
              x: p.x,
              y: p.y,
              text: `${player.player_clean} ${p.h.public_rating.toFixed(1)}`,
              color
            });
          }

          const dKey = itemDetailKey(p.h);
          if (!monthDetailMap.has(dKey)) {
            monthDetailMap.set(dKey, { month_key: p.h.month_key, date: p.h.date || null, x: p.x, points: [], details: [] });
          }
          const itemWrap = monthDetailMap.get(dKey);
          itemWrap.points.push({ x: p.x, y: p.y, color });
          itemWrap.details.push({
            label: player.player_clean,
            dash: dashes.get(key),
            value: p.h.rank ? `${p.h.public_rating.toFixed(1)} (第${p.h.rank}名)` : `${p.h.public_rating.toFixed(1)}分`,
            color
          });
        });
      });

      if (labelCandidates.length > 0) {
        placePointLabels(svg, labelCandidates, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 8,
          leaderColor: colors.textMuted
        });
      }
      if (endLabels.length > 0) {
        placeEndLabels(svg, endLabels, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 9,
          background: colors.bg
        });
      }

      Array.from(monthDetailMap.values()).sort((a, b) => a.x - b.x).forEach(v => interactiveData.push(v));
      this._renderLegend(svg, legendItems, width, margin, colors);

    } else if (mode === 'multi-rank') {
      // =========================================================================
      // 分支 5：多人-对比排名（Y 轴倒置）
      // =========================================================================
      const rankRowsOf = player => (isDateAxis && Array.isArray(player.annual_snapshots) && player.annual_snapshots.length > 0)
        ? player.annual_snapshots
        : (player.history || []);
      let allRanks = [];
      players.forEach(p => {
        rankRowsOf(p).forEach(h => {
          if (inAxis(h) && h.rank !== null && h.rank !== undefined) {
            allRanks.push(h.rank);
          }
        });
      });

      if (allRanks.length === 0) {
        this.container.innerHTML = '<div class="ratings-chart-empty">选定棋手在时间范围内无排名记录。</div>';
        return;
      }

      const rankTicks = buildNiceRankTicks(Math.max(...allRanks), Math.min(...allRanks));
      const maxRank = rankTicks.at(-1);

      const getY = (rankVal) => {
        const ratio = (rankVal - rankTicks[0]) / (maxRank - rankTicks[0]);
        return margin.top + (0.04 + ratio * 0.96) * plotHeight;
      };

      // Y 轴标题（多人排名）
      const yTitle = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      yTitle.setAttribute('class', 'chart-axis-label');
      yTitle.setAttribute('x', margin.left);
      yTitle.setAttribute('y', margin.top - 12);
      yTitle.setAttribute('text-anchor', 'start');
      yTitle.setAttribute('fill', colors.textMuted);
      yTitle.setAttribute('font-size', '11');
      yTitle.setAttribute('font-weight', '600');
      yTitle.textContent = isDateAxis ? '榜单排名' : '当月排名';
      svg.appendChild(yTitle);

      for (const val of rankTicks) {
        const y = getY(val);

        if (this.options.showGrid) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', margin.left);
          line.setAttribute('y1', y);
          line.setAttribute('x2', margin.left + plotWidth);
          line.setAttribute('y2', y);
          line.setAttribute('stroke', colors.grid);
          svg.appendChild(line);
        }

        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('x', margin.left - 8);
        txt.setAttribute('y', y + 3);
        txt.setAttribute('text-anchor', 'end');
        txt.setAttribute('fill', colors.textMuted);
        txt.setAttribute('font-size', '10');
        txt.textContent = workspace ? String(val) : `第 ${val} 名`;
        svg.appendChild(txt);
      }

      const legendItems = [];
      const emptyNotes = [];
      const monthDetailMap = new Map();
      const labelCandidates = [];
      const endLabels = [];
      const dotStrokeW = effPtSize <= 3 ? '0.8' : '1.2';
      const sqRadius = Math.max(1.8, effPtSize - 0.6);

      allPlayers.forEach(player => {
        const key = playerColorKey(player);
        const color = colorMap.get(key) || PALETTE[0];
        const pHistory = rankRowsOf(player).filter(h => inAxis(h) && h.rank !== null && h.rank !== undefined);
        if (pHistory.length === 0) {
          emptyNotes.push(`${player.player_clean}：所选范围内无排名记录`);
          return;
        }
        legendItems.push({label: player.player_clean, color, key, dash: dashes.get(key), hidden: this._hiddenSeries.has(key)});
      });
      notes.push(...emptyNotes);

      players.forEach((player, pIdx) => {
        const key = playerColorKey(player);
        const color = colorMap.get(key) || PALETTE[pIdx % PALETTE.length];
        const pHistory = rankRowsOf(player).filter(h => inAxis(h) && h.rank !== null && h.rank !== undefined);
        if (pHistory.length === 0) return;

        const pts = pHistory.map(h => ({ x: getXItem(h), y: getY(h.rank), h }));
        const segments = seriesSegments(pts);
        segments.forEach(segment => {
          const pathD = pathForPoints(segment, useSmooth, true);
          if (!pathD) return;
          const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          pathEl.setAttribute('class', 'chart-line');
          pathEl.setAttribute('data-player', player.player_clean);
          pathEl.setAttribute('data-player-key', key);
          pathEl.setAttribute('d', pathD);
          pathEl.setAttribute('fill', 'none');
          pathEl.setAttribute('stroke', color);
          if (dashes.get(key)) pathEl.setAttribute('stroke-dasharray', dashes.get(key));
          pathEl.setAttribute('stroke-width', this.options.lineWidth);
          svg.appendChild(pathEl);
        });

        const pRanks = pts.map(pt => pt.h.rank);
        const extremes = extremeIndexes(pRanks);

        pts.forEach((p, idx) => {
          const isEndpoint = idx === 0 || idx === pts.length - 1;
          const pointIsExtreme = extremes.has(idx);
          const isExtreme = isEndpoint || pointIsExtreme;
          if (showPoints && shouldDrawPointDot(idx, pts, isExtreme)) {
            const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            rect.setAttribute('class', 'chart-point');
            rect.setAttribute('data-player', player.player_clean);
            rect.setAttribute('data-player-key', key);
            rect.setAttribute('x', p.x - sqRadius);
            rect.setAttribute('y', p.y - sqRadius);
            rect.setAttribute('width', sqRadius * 2);
            rect.setAttribute('height', sqRadius * 2);
            rect.setAttribute('fill', color);
            rect.setAttribute('stroke', colors.bg);
            rect.setAttribute('stroke-width', dotStrokeW);
            svg.appendChild(rect);
          }

          const wantAllLabels = labelMode === 'all' && shouldDisplayLabel(idx, pRanks, pts.length, true);
          const wantExtremeLabel = labelMode === 'extreme' && pointIsExtreme && !isEndpoint;
          if (wantAllLabels || wantExtremeLabel) {
            labelCandidates.push({
              x: p.x,
              anchorY: p.y,
              text: String(p.h.rank),
              color,
              preferAbove: pIdx % 2 === 0,
              priority: isEndpoint ? 4 : (pointIsExtreme ? 3 : 1),
              offset: Math.max(6, sqRadius + 4)
            });
          }

          if ((labelMode === 'endpoint' || labelMode === 'extreme') && idx === pts.length - 1) {
            endLabels.push({
              x: p.x,
              y: p.y,
              text: `${player.player_clean} 第${p.h.rank}名`,
              color
            });
          }

          const dKey = itemDetailKey(p.h);
          if (!monthDetailMap.has(dKey)) {
            monthDetailMap.set(dKey, { month_key: p.h.month_key, date: p.h.date || null, x: p.x, points: [], details: [] });
          }
          const itemWrap = monthDetailMap.get(dKey);
          itemWrap.points.push({ x: p.x, y: p.y, color });
          itemWrap.details.push({
            label: player.player_clean,
            dash: dashes.get(key),
            value: `第 ${p.h.rank} 名${p.h.public_rating ? ' (' + p.h.public_rating.toFixed(1) + '分)' : ''}`,
            color
          });
        });
      });

      if (labelCandidates.length > 0) {
        placePointLabels(svg, labelCandidates, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 8,
          leaderColor: colors.textMuted
        });
      }
      if (endLabels.length > 0) {
        placeEndLabels(svg, endLabels, { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight }, {
          fontSize: 9,
          background: colors.bg
        });
      }

      monthDetailMap.forEach(v => interactiveData.push(v));
      this._renderLegend(svg, legendItems, width, margin, colors);
    }

    // 交互十字准线、数据点发光圈与 Tooltip 浮层
    interactiveData.sort((a,b) => a.x - b.x);
    this._attachInteractivity(svgWrap, svg, interactiveData, margin, plotWidth, plotHeight, colors);
    if (workspace) {
      this._installPin(svg, interactiveData, margin, plotHeight, colors, isDateAxis, getX);
    }

    svgWrap.appendChild(svg);
    this.container.appendChild(svgWrap);

    if (notes.length > 0) {
      const note = document.createElement('p');
      note.className = 'ratings-chart-note';
      note.textContent = notes.join(' · ');
      this.container.appendChild(note);
    }
  }

  _installPin(svg, items, margin, plotHeight, colors, isDate, getX) {
    const group = document.createElementNS(svg.namespaceURI, 'g');
    group.setAttribute('class', 'chart-fixed');
    group.setAttribute('pointer-events', 'none');
    svg.appendChild(group);
    const byKey = new Map(items.map(item => [plotTimeKey(item, isDate), item]));
    if (isDate && this.options.sampling !== 'all') {
      this._pinNeedsSample = key => !byKey.has(key);
    }
    const add = (tag, attrs) => {
      const el = document.createElementNS(svg.namespaceURI, tag);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
      group.appendChild(el);
      return el;
    };
    this._drawPin = () => {
      group.replaceChildren();
      const {pinKey, pinLabel, mode, metric} = this.options;
      if (!pinKey) return;
      const item = byKey.get(pinKey);
      const date = String(pinKey).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      const x = item?.x ?? getX(isDate ? date : pinKey);
      if (!Number.isFinite(x) || x < margin.left || x > svg.viewBox.baseVal.width - margin.right) return;
      add('line', {x1:x, x2:x, y1:margin.top-4, y2:margin.top+plotHeight, stroke:colors.textMuted});
      const points = item?.points || [];
      for (const {y, color, rank} of points) {
        if (rank || mode === 'multi-rank' || metric === 'rank') {
          add('path', {d:`M${x} ${y-5}l5 5 -5 5 -5 -5Z`, fill:colors.bg, stroke:color, 'stroke-width':2});
        } else {
          add('circle', {cx:x, cy:y, r:4.5, fill:color, stroke:colors.bg, 'stroke-width':1.5});
        }
      }
      if (pinLabel && points.length) {
        const y = Math.min(...points.map(p => p.y)) - 13;
        const tx = Math.max(margin.left+30, Math.min(x, svg.viewBox.baseVal.width-margin.right-30));
        add('rect', {x:tx-30,y:y-14,width:60,height:20,rx:3,fill:colors.primaryLine});
        add('text', {x:tx,y,'text-anchor':'middle',fill:colors.onAccent,'font-size':12}).textContent = pinLabel;
      }
    };
    this._drawPin();
  }

  _drawSingleRatingLine(svg, segments, player, colors, useSmooth) {
    segments.forEach(segment => {
      const pathD = pathForPoints(segment, useSmooth);
      if (!pathD) return;
      const lineEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      lineEl.setAttribute('class', 'chart-line chart-line-rating');
      lineEl.setAttribute('data-player', player.player_clean);
      lineEl.setAttribute('d', pathD);
      lineEl.setAttribute('fill', 'none');
      lineEl.setAttribute('stroke', colors.primaryLine);
      lineEl.setAttribute('stroke-width', this.options.lineWidth);
      svg.appendChild(lineEl);
    });
  }

  _renderLegend(svg, items, width, margin, colors) {
    if (!items || items.length === 0) return;
    const legendG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    legendG.setAttribute('class', 'chart-legend');

    const measureItemWidth = text => {
      let cjk = 0;
      let ascii = 0;
      for (const ch of String(text || '')) {
        if (ch.charCodeAt(0) > 127) cjk += 1;
        else ascii += 1;
      }
      return Math.ceil(cjk * 11 + ascii * 6.5 + 32);
    };

    const itemWidths = items.map(it => measureItemWidth(it.label));
    const totalW = itemWidths.reduce((s, w) => s + w, 0);
    const safeLeft = margin.left + 68;
    const safeRight = width - margin.right - 68;
    const availW = Math.max(240, safeRight - safeLeft);
    const willWrap = totalW > availW;

    let curX = !willWrap ? safeLeft + (availW - totalW) / 2 : safeLeft;
    let curY = willWrap ? margin.top - 22 : margin.top - 16;

    items.forEach((item, idx) => {
      const itemW = itemWidths[idx];
      if (curX + itemW > width - margin.right - 20 && idx > 0) {
        curX = safeLeft;
        curY += 14;
      }
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'chart-legend-item');
      g.setAttribute('data-legend-player', item.label);
      const toggleable = Boolean(item.key);
      g.style.cursor = toggleable ? 'pointer' : 'default';

      const marker = document.createElementNS('http://www.w3.org/2000/svg', item.dash == null ? 'circle' : 'path');
      if (item.dash == null) {
        marker.setAttribute('cx', curX + 5);
        marker.setAttribute('cy', curY - 4);
        marker.setAttribute('r', '4.5');
        marker.setAttribute('fill', item.color);
      } else {
        marker.setAttribute('d', `M${curX} ${curY - 4}h11`);
        marker.setAttribute('stroke', item.color);
        marker.setAttribute('stroke-width', '3');
        if (item.dash) marker.setAttribute('stroke-dasharray', '4 3');
      }
      g.appendChild(marker);

      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      txt.setAttribute('class', 'chart-legend-text');
      txt.setAttribute('x', curX + 14);
      txt.setAttribute('y', curY);
      txt.setAttribute('fill', colors.textMuted);
      txt.setAttribute('font-size', '11');
      txt.setAttribute('font-weight', '500');
      txt.textContent = item.label;
      g.appendChild(txt);

      if (toggleable) {
        g.setAttribute('data-legend-key', item.key);
        g.setAttribute('tabindex', '0');
        g.setAttribute('role', 'button');
        g.setAttribute('aria-pressed', item.hidden ? 'false' : 'true');
        g.setAttribute('aria-label', `${item.label}${item.hidden ? '（已隐藏）' : ''}；点击切换显示，Alt 或双击只显示这一条`);
        if (item.hidden) {
          g.style.opacity = '0.55';
          txt.style.textDecoration = 'line-through';
        }
        g.classList.add('is-toggleable');
        if (item.hidden) g.classList.add('is-hidden');

        let lastActivation = 0;
        const activate = event => {
          const now = Date.now();
          if (now - lastActivation < 300) return;
          lastActivation = now;
          if (event && (event.altKey || event.metaKey || event.ctrlKey)) this._isolateSeries(item.key);
          else this._toggleSeries(item.key);
        };
        g.addEventListener('click', event => {
          event.stopPropagation();
          // 键盘激活已由 keydown 处理；忽略 role=button 合成的 detail=0 点击，避免双触发。
          if (event.detail === 0) return;
          activate(event);
        });
        g.addEventListener('dblclick', event => {
          event.preventDefault();
          event.stopPropagation();
          this._isolateSeries(item.key);
        });
        g.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activate(event);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            if (this._hiddenSeries.size > 0) {
              this._hiddenSeries.clear();
              this.render();
            }
          }
        });
      }

      const matchPlayer = p => Boolean(p && (p === item.label || item.label.includes(p) || p.includes(item.label)));

      // 悬停聚焦交互：加粗并高亮本曲线，淡化其他曲线（已隐藏系列不参与）
      if (!item.hidden) {
        g.addEventListener('mouseenter', () => {
          txt.setAttribute('fill', colors.text);
          txt.setAttribute('font-weight', '700');
          svg.querySelectorAll('.chart-line').forEach(line => {
            if (matchPlayer(line.getAttribute('data-player'))) {
              line.style.strokeWidth = `${Number(this.options.lineWidth) + 2}px`;
              line.style.opacity = '1';
            } else {
              line.style.opacity = '0.18';
            }
          });
          svg.querySelectorAll('.chart-point').forEach(pt => {
            if (matchPlayer(pt.getAttribute('data-player'))) {
              pt.style.opacity = '1';
            } else {
              pt.style.opacity = '0.12';
            }
          });
        });

        g.addEventListener('mouseleave', () => {
          txt.setAttribute('fill', colors.textMuted);
          txt.setAttribute('font-weight', '500');
          svg.querySelectorAll('.chart-line').forEach(line => {
            line.style.strokeWidth = `${this.options.lineWidth}px`;
            line.style.opacity = '1';
          });
          svg.querySelectorAll('.chart-point').forEach(pt => {
            pt.style.opacity = '1';
          });
        });
      }

      legendG.appendChild(g);
      curX += itemW;
    });

    svg.appendChild(legendG);

    const focusKey = this._pendingFocusLegendKey;
    this._pendingFocusLegendKey = null;
    if (focusKey) {
      const target = Array.from(legendG.querySelectorAll('.chart-legend-item'))
        .find(node => node.getAttribute('data-legend-key') === focusKey);
      if (target && typeof target.focus === 'function') target.focus();
    }
  }

  // 图例点击：切换单条曲线的显示；至少保留一条有数据的曲线。
  _toggleSeries(key) {
    if (!key) return;
    const players = this.data?.players || [];
    if (this._hiddenSeries.has(key)) {
      this._hiddenSeries.delete(key);
    } else {
      const dataKeys = players
        .filter(player => Array.isArray(player.history) && player.history.length > 0)
        .map(playerColorKey);
      const visibleData = dataKeys.filter(item => !this._hiddenSeries.has(item));
      if (dataKeys.includes(key) && visibleData.length <= 1) return;
      this._hiddenSeries.add(key);
    }
    this._pendingFocusLegendKey = key;
    this.render();
    this.options.onVisibilityChange?.();
  }

  // 图例隔离：只保留当前系列，其余全部隐藏。
  _isolateSeries(key) {
    if (!key) return;
    const players = this.data?.players || [];
    this._hiddenSeries = new Set(players.map(playerColorKey).filter(item => item && item !== key));
    this._pendingFocusLegendKey = key;
    this.render();
    this.options.onVisibilityChange?.();
  }

  // 交互：准线、发光点圈、吸附 Tooltip；鼠标／触摸／键盘均可查看单月详情。
  _attachInteractivity(wrap, svg, interactiveData, margin, plotWidth, plotHeight, colors) {
    if (interactiveData.length === 0) return;
    const ids = this._ids();

    const crosshair = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    crosshair.setAttribute('class', 'chart-crosshair');
    crosshair.setAttribute('id', ids.crosshair);
    crosshair.setAttribute('y1', margin.top);
    crosshair.setAttribute('y2', margin.top + plotHeight);
    crosshair.setAttribute('stroke', colors.textMuted);
    crosshair.setAttribute('stroke-dasharray', '3 3');
    crosshair.setAttribute('stroke-width', '1.2');
    crosshair.style.display = 'none';
    svg.appendChild(crosshair);

    // 点位高亮发光圈组
    const haloGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    haloGroup.setAttribute('class', 'chart-halo-group');
    haloGroup.setAttribute('id', ids.halo);
    svg.appendChild(haloGroup);

    const tooltip = document.createElement('div');
    tooltip.id = ids.tooltip;
    tooltip.className = 'ratings-chart-tooltip';
    tooltip.style.display = 'none';
    tooltip.setAttribute('role', 'tooltip');
    wrap.appendChild(tooltip);
    this.tooltip = tooltip;

    // 键盘操作时的屏幕阅读器播报（视觉隐藏，不占用焦点序列）。
    const live = document.createElement('p');
    live.className = 'ratings-chart-live';
    live.setAttribute('aria-live', 'polite');
    wrap.appendChild(live);
    this._live = live;

    const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    overlay.setAttribute('class', 'chart-overlay');
    overlay.setAttribute('x', margin.left);
    overlay.setAttribute('y', margin.top);
    overlay.setAttribute('width', plotWidth);
    overlay.setAttribute('height', plotHeight);
    overlay.setAttribute('fill', 'transparent');
    overlay.setAttribute('tabindex', '0');
    overlay.setAttribute('focusable', 'true');
    overlay.setAttribute('role', 'application');
    overlay.setAttribute('aria-label', '图表数据；使用左右方向键查看各月数值，Home 与 End 跳到首尾');
    overlay.style.cursor = 'crosshair';
    overlay.style.outline = 'none';

    let activeIndex = -1;

    const headerTextOf = nearest => {
      if (nearest.date) return String(nearest.date);
      const monthString = String(nearest.month_key || '');
      if (monthString.length >= 6) {
        return `${monthString.slice(0, 4)}年${parseInt(monthString.slice(4), 10)}月`;
      }
      return monthString;
    };

    const showPoint = (nearest, viewportY) => {
      this.options.onHover?.(nearest);
      crosshair.setAttribute('x1', nearest.x);
      crosshair.setAttribute('x2', nearest.x);
      crosshair.style.display = 'block';

      haloGroup.innerHTML = '';
      if (nearest.points) {
        nearest.points.forEach(pt => {
          const halo = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          halo.setAttribute('cx', pt.x);
          halo.setAttribute('cy', pt.y);
          halo.setAttribute('r', '9');
          halo.setAttribute('fill', 'none');
          halo.setAttribute('stroke', pt.color);
          halo.setAttribute('stroke-width', '2.5');
          halo.setAttribute('opacity', '0.9');
          haloGroup.appendChild(halo);

          const inner = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          inner.setAttribute('cx', pt.x);
          inner.setAttribute('cy', pt.y);
          inner.setAttribute('r', '3.5');
          inner.setAttribute('fill', pt.color);
          haloGroup.appendChild(inner);
        });
      }

      const headerText = headerTextOf(nearest);
      let html = `<div class="tooltip-header"><strong>${escapeXml(headerText)}</strong></div>`;
      nearest.details.forEach(item => {
        html += `
          <div class="tooltip-row">
            ${item.dash == null ? `<span class="tooltip-bullet" style="background-color: ${item.color};"></span>`
              : `<span class="tooltip-line" style="border-top: 3px ${item.dash ? 'dashed' : 'solid'} ${item.color}"></span>`}
            <span class="tooltip-label">${escapeXml(item.label)}:</span>
            <strong class="tooltip-value" style="color:${item.color}">${escapeXml(item.value)}</strong>
          </div>
        `;
      });
      tooltip.innerHTML = html;
      tooltip.style.display = 'block';

      const wrapRect = wrap.getBoundingClientRect();
      // Use the actual SVG scale and the measured readout, including zoom and long names.
      const point = new DOMPoint(nearest.x, 0).matrixTransform(svg.getScreenCTM());
      const leftEdge = Math.max(8, wrapRect.left + 4);
      const rightEdge = Math.min(innerWidth - 8, wrapRect.right - 4);
      const roomLeft = point.x - 14 - leftEdge;
      const roomRight = rightEdge - point.x - 14;
      tooltip.style.minWidth = '0';
      tooltip.style.maxWidth = Math.min(280, Math.max(0, roomLeft, roomRight)) + 'px';
      tooltip.style.left = '0';
      tooltip.style.maxHeight = Math.max(0, innerHeight - 16) + 'px';
      tooltip.style.overflow = 'hidden';
      const box = tooltip.getBoundingClientRect();
      const left = roomRight >= box.width || roomRight >= roomLeft
        ? point.x + 14 : point.x - 14 - box.width;
      const bottom = Math.min(innerHeight - 8, wrapRect.bottom) - box.height;
      const top = Math.min(bottom, Math.max(wrapRect.top, (viewportY ?? wrapRect.top + 48) - 24));
      tooltip.style.left = (Math.max(leftEdge, Math.min(left, rightEdge - box.width)) - wrapRect.left) + 'px';
      tooltip.style.top = (Math.max(8, top) - wrapRect.top) + 'px';

      live.textContent = `${headerText}：${nearest.details.map(item => `${item.label} ${item.value}`).join('；')}`;
    };

    const hidePoint = () => {
      this.options.onHover?.(null);
      crosshair.style.display = 'none';
      tooltip.style.display = 'none';
      haloGroup.innerHTML = '';
    };

    const nearestFromX = svgX => {
      let nearest = null;
      let minDis = Infinity;
      interactiveData.forEach(item => {
        const distance = Math.abs(item.x - svgX);
        if (distance < minDis) { minDis = distance; nearest = item; }
      });
      return nearest;
    };

    const brushEnabled = typeof this.options.onBrushRange === 'function';
    let brush = null;
    let ignoreClick = false;
    if (brushEnabled) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('class', 'chart-brush-rect');
      rect.setAttribute('y', margin.top);
      rect.setAttribute('height', plotHeight);
      rect.style.display = 'none';
      svg.appendChild(rect);
      const points = [...interactiveData].sort((a, b) => a.x - b.x);
      const plotX = event => Math.max(margin.left, Math.min(margin.left + plotWidth, getSvgCoordinates(svg, event).x));
      const clearBrush = () => {
        brush = null;
        rect.style.display = 'none';
      };
      overlay.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.pointerType === 'touch') return;
        ignoreClick = false;
        brush = {id: event.pointerId, start: plotX(event)};
        overlay.setPointerCapture(event.pointerId);
      });
      overlay.addEventListener('pointermove', event => {
        if (brush?.id !== event.pointerId) return;
        const x = plotX(event);
        const width = Math.abs(x - brush.start);
        if (width < 4 && rect.style.display === 'none') return;
        rect.setAttribute('x', Math.min(x, brush.start));
        rect.setAttribute('width', width);
        rect.style.display = '';
        hidePoint();
      });
      overlay.addEventListener('pointerup', event => {
        if (brush?.id !== event.pointerId) return;
        const start = brush.start;
        const end = plotX(event);
        ignoreClick = Math.abs(start - end) >= 4;
        clearBrush();
        if (Math.abs(start - end) < 16) return;

        const left = Math.min(start, end);
        const right = Math.max(start, end);
        const first = points.find(item => item.x >= left);
        const last = points.findLast(item => item.x <= right);
        if (!first || !last || first.x >= last.x) return;
        const isDate = Boolean(first.date && last.date);
        const startKey = plotTimeKey(first, isDate);
        const endKey = plotTimeKey(last, isDate);
        if (startKey && endKey > startKey) this.options.onBrushRange({startKey, endKey});
      });
      overlay.addEventListener('pointercancel', clearBrush);
      overlay.addEventListener('lostpointercapture', clearBrush);
      overlay.addEventListener('dblclick', () => this.options.onResetZoom?.());
    }

    let touchPinned = false;
    overlay.addEventListener('pointermove', event => {
      if (brush || event.pointerType === 'touch') return;
      touchPinned = false;
      const coords = getSvgCoordinates(svg, event);
      const nearest = nearestFromX(coords.x);
      if (nearest) showPoint(nearest, event.clientY);
    });

    // 触摸点选与拖动同样展开当月记录（不依赖 hover）。
    const handleTouch = event => {
      const touch = event.touches?.[0] || event.changedTouches?.[0];
      if (!touch) return;
      touchPinned = true;
      const coords = getSvgCoordinates(svg, touch);
      const nearest = nearestFromX(coords.x);
      if (nearest) showPoint(nearest, touch.clientY);
    };
    overlay.addEventListener('touchstart', handleTouch, {passive: true});
    overlay.addEventListener('touchmove', handleTouch, {passive: true});

    overlay.addEventListener('click', event => {
      if (ignoreClick) {
        ignoreClick = false;
        return;
      }
      const coords = getSvgCoordinates(svg, event);
      const nearest = nearestFromX(coords.x);
      if (nearest) {
        if (this.options.workspace && this.options.onPointClick) hidePoint();
        else showPoint(nearest, event.clientY);
        if (typeof this.options.onPointClick === 'function') {
          this.options.onPointClick({
            month_key: nearest.month_key, date: nearest.date || null,
            pointerType: event.sourceCapabilities?.firesTouchEvents ? 'touch' : event.pointerType,
          });
        }
      }
    });

    this._highlightHelper = {
      showByKey: keyOrDate => {
        const key = String(keyOrDate || '').trim();
        if (!key) return;
        const hit = interactiveData.find(d => {
          if (d.date && d.date === key) return true;
          const mk = String(d.month_key || '');
          const mkDash = mk.length === 6 ? `${mk.slice(0, 4)}-${mk.slice(4)}` : mk;
          return mk === key || mkDash === key;
        });
        if (hit) showPoint(hit, null);
      },
      hide: hidePoint,
    };

    // Touch taps can produce a compatibility mouseleave as the page settles.
    overlay.addEventListener('mouseleave', () => { if (!touchPinned) hidePoint(); });
    overlay.addEventListener('blur', () => {
      if (!touchPinned) hidePoint();
      overlay.style.outline = 'none';
    });
    overlay.addEventListener('keydown', event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      if (this.options.onNavigate) {
        hidePoint();
        this.options.onNavigate(event.key);
        return;
      }
      if (event.key === 'Escape') {
        activeIndex = -1;
        hidePoint();
        overlay.blur();
        return;
      }
      if (event.key === 'Home') activeIndex = 0;
      else if (event.key === 'End') activeIndex = interactiveData.length - 1;
      else if (activeIndex < 0) activeIndex = 0;
      else if (event.key === 'ArrowRight') activeIndex = Math.min(interactiveData.length - 1, activeIndex + 1);
      else if (event.key === 'ArrowLeft') activeIndex = Math.max(0, activeIndex - 1);
      showPoint(interactiveData[activeIndex], null);
    });
    overlay.addEventListener('focus', () => {
      overlay.style.outline = `2px solid ${colors.primaryLine}`;
    });

    svg.appendChild(overlay);
  }

  focusPlayer(player) {
    const svg = this.svg;
    if (!svg) return;
    const key = player ? playerColorKey(player) : '';
    const lines = [...svg.querySelectorAll('.chart-line[data-player-key]')];
    const active = key && lines.some(line => line.dataset.playerKey === key);
    for (const line of lines) {
      line.classList.toggle('is-focused', Boolean(active && line.dataset.playerKey === key));
    }
    for (const mark of svg.querySelectorAll('[data-player-key]')) {
      mark.classList.toggle('is-dimmed', Boolean(active && mark.dataset.playerKey !== key));
    }
  }

  // 复制走势数据为 TSV 表格 (可直接粘贴至 Excel)
  copyDataTsv() {
    if (!this.data || !this.data.players || this.data.players.length === 0) return false;
    const isDate = this.data.time_scale === 'date' || this.options.timeScale === 'date';
    const lines = [isDate ? '棋手\t日期\t等级分\t排名\t分值变动\t排名变动' : '棋手\t月份\t等级分\t当月排名\t分值变动\t排名变动'];
    this.data.players.forEach(p => {
      (p.history || []).forEach(h => {
        lines.push([
          p.player_clean,
          h.date || h.month_str || h.month_key,
          h.public_rating !== null && h.public_rating !== undefined ? h.public_rating.toFixed(1) : '-',
          h.rank !== null && h.rank !== undefined ? h.rank : '-',
          h.rating_change || '-',
          h.rank_change || '-'
        ].join('\t'));
      });
    });
    const tsv = lines.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(tsv);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = tsv;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  }

  // 全屏大图查看（布局清晰无畸变，控件齐全）
  openFullscreen(systemName = '等级分') {
    if (!this.data) return;
    const parentDialog = document.body;
    let modal = document.getElementById('ratingsFullscreenModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'ratingsFullscreenModal';
      modal.className = 'ratings-fullscreen-modal';
      modal.innerHTML = `
        <div class="ratings-fullscreen-header">
          <div class="ratings-fullscreen-title-wrap">
            <h3 id="fullscreenModalTitle">${iconSvg('chart', 16)} <span>等级分走势</span></h3>
            <span class="ratings-fullscreen-sub" id="fullscreenModalSub"></span>
          </div>
          <div class="ratings-fullscreen-actions">
            <label class="ratings-checkbox-label">
              <input type="checkbox" id="chkFsSmooth" checked> 平滑曲线
            </label>
            <label class="ratings-checkbox-label">
              <input type="checkbox" id="chkFsGrid" checked> 网格
            </label>
            <label class="ratings-checkbox-label">
              <input type="checkbox" id="chkFsPoints" checked> 数据点
            </label>
            <label class="ratings-checkbox-label">
              <input type="checkbox" id="chkFsLabels" checked> 数值
            </label>
            <button class="btn btn-sm" id="btnFsExportPng">${iconSvg('download', 14)} 导出 PNG</button>
            <button class="btn btn-sm" id="btnFsExportSvg">${iconSvg('download', 14)} 导出 SVG</button>
            <button class="btn btn-sm btn-gold" id="btnFsClose">${iconSvg('close', 14)} 退出全屏</button>
          </div>
        </div>
        <div class="ratings-fullscreen-body" id="fullscreenChartContainer"></div>
      `;
      parentDialog.appendChild(modal);
      this._ownedModal = true;

      const closeModal = () => {
        modal.classList.remove('open');
        if (this._fullscreenRenderer) {
          this._fullscreenRenderer.destroy();
          this._fullscreenRenderer = null;
        }
        this._fullscreenOpener?.focus();
      };
      modal.querySelector('#btnFsClose').onclick = closeModal;
      this._fullscreenKeyHandler = event => {
        if (event.key !== 'Escape' || !modal.classList.contains('open')) return;
        event.preventDefault();
        event.stopPropagation();
        closeModal();
      };
      window.addEventListener('keydown', this._fullscreenKeyHandler, true);
    }

    modal.querySelector('#btnFsExportPng').onclick = () => (this._fullscreenRenderer || this).exportPng('fullscreen_chart');
    modal.querySelector('#btnFsExportSvg').onclick = () => (this._fullscreenRenderer || this).exportSvg('fullscreen_chart');

    const pNames = (this.data.players || []).map(p => p.player_clean).join('、');
    const titleEl = modal.querySelector('#fullscreenModalTitle span');
    if (titleEl) titleEl.textContent = `${systemName}历史走势`;
    else modal.querySelector('#fullscreenModalTitle').textContent = `${systemName}历史走势`;
    modal.querySelector('#fullscreenModalSub').textContent = `当前对比棋手: ${pNames}`;

    const fsContainer = modal.querySelector('#fullscreenChartContainer');
    if (this._fullscreenRenderer) this._fullscreenRenderer.destroy();
    fsContainer.innerHTML = '';
    const fsRenderer = new RatingChartRenderer(fsContainer, {
      ...this.options,
      onHover: null, onPointClick: null, onNavigate: null, onVisibilityChange: null,
      lineWidth: 2.2,
      onBrushRange: this.options.onBrushRange ? bounds => fsRenderer.setOptions(bounds) : null,
      onResetZoom: () => fsRenderer.setOptions({startKey: null, endKey: null})
    });
    this._fullscreenRenderer = fsRenderer;
    fsRenderer.setData(this.data, this.hiddenIndexes());

    modal.querySelector('#chkFsSmooth').checked = this.options.smooth;
    modal.querySelector('#chkFsGrid').checked = this.options.showGrid;
    modal.querySelector('#chkFsPoints').checked = this.options.showPoints !== false;
    modal.querySelector('#chkFsLabels').checked = this.options.labelMode !== 'none' && this.options.showLabels !== false;

    modal.querySelector('#chkFsSmooth').onchange = (e) => fsRenderer.setOptions({ smooth: e.target.checked });
    modal.querySelector('#chkFsGrid').onchange = (e) => fsRenderer.setOptions({ showGrid: e.target.checked });
    modal.querySelector('#chkFsPoints').onchange = (e) => fsRenderer.setOptions({ showPoints: e.target.checked });
    modal.querySelector('#chkFsLabels').onchange = (e) => fsRenderer.setOptions({ labelMode: e.target.checked ? 'all' : 'none' });

    this._fullscreenOpener = document.activeElement;
    modal.classList.add('open');
    modal.querySelector('#btnFsClose').focus();
  }

  // The workspace hides the SVG title and legend. Measure the actual export
  // outside that workspace, including any extra rows needed for long names.
  _measureExport(clone, width, height) {
    const host = document.createElement('div');
    Object.assign(host.style, {position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden'});
    host.attachShadow({mode: 'closed'}).append(clone);
    document.body.append(host);
    try {
      const items = [...clone.querySelectorAll('.chart-legend-item')];
      const rows = [];
      for (const item of items) {
        const box = item.getBBox();
        let row = rows.at(-1);
        if (!row || row.width + 18 + box.width > width - 32) {
          row = {items: [], width: 0, height: 0};
          rows.push(row);
        }
        if (row.items.length) row.width += 18;
        row.items.push({item, box, x: row.width});
        row.width += box.width;
        row.height = Math.max(row.height, box.height);
      }
      const plotTop = Number(this.svg.querySelector('.chart-overlay')?.getAttribute('y') || 0);
      let bottom = Math.min(plotTop - 14, ...[...clone.querySelectorAll('.chart-axis-label')].map(el => el.getBBox().y - 5));
      for (const row of rows.reverse()) {
        bottom -= row.height;
        for (const {item, box, x} of row.items) {
          const left = (width - row.width) / 2 + x;
          item.setAttribute('transform', `translate(${left - box.x} ${bottom - box.y})`);
        }
        bottom -= 5;
      }
      for (const label of [...clone.querySelectorAll('.chart-title, .chart-subtitle')].reverse()) {
        label.setAttribute('x', width / 2);
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('y', 0);
        const box = label.getBBox();
        bottom -= box.height;
        label.setAttribute('y', bottom - box.y);
        bottom -= 4;
      }
      return computeTightSvgViewBox(clone, width, height, 12);
    } finally {
      host.remove();
    }
  }

  _buildExportableSvg() {
    if (!this.svg) return null;
    const vb = this.svg.viewBox?.baseVal;
    const baseW = (vb && vb.width) ? vb.width : 1000;
    const baseH = (vb && vb.height) ? vb.height : 560;
    const subtitle = this.options.exportSubtitle;

    const clone = this.svg.cloneNode(true);
    clone.querySelectorAll('.chart-fixed, .chart-crosshair, .chart-halo-group, .chart-overlay, .chart-brush-rect').forEach(el => el.remove());
    clone.querySelector('#chartCrosshair')?.remove();
    clone.querySelector('#chartHoverHaloGroup')?.remove();
    clone.querySelector('rect[fill="transparent"]')?.remove();

    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.style.fontFamily = getComputedStyle(this.svg).fontFamily;
    const themeColors = getThemeColors(this.options.theme);
    if (subtitle) {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('class', 'chart-subtitle');
      text.setAttribute('font-size', '12');
      text.setAttribute('fill', themeColors.textMuted);
      text.textContent = subtitle;
      clone.appendChild(text);
    }
    const {vx, vy, vw, vh} = this._measureExport(clone, baseW, baseH);
    clone.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
    clone.setAttribute('width', String(vw));
    clone.setAttribute('height', String(vh));

    const bgRect = clone.querySelector('.chart-bg-rect') || clone.querySelector('rect');
    if (bgRect) {
      bgRect.setAttribute('x', String(vx));
      bgRect.setAttribute('y', String(vy));
      bgRect.setAttribute('width', String(vw));
      bgRect.setAttribute('height', String(vh));
      bgRect.setAttribute('rx', '0');
    }

    let finalVh = vh;
    const wm = window.GoViewerExportWatermark?.appendSvgWatermark?.(clone, {
      vx, vy, vw, vh,
      bgRect,
      theme: themeColors.isDark ? 'dark' : 'light',
      color: themeColors.textMuted,
      borderColor: themeColors.gridDashed,
    });
    if (wm) finalVh = wm.vh;

    return {
      svgString: new XMLSerializer().serializeToString(clone),
      width: vw,
      height: finalVh
    };
  }

  async exportSvg(filename = 'rating_chart') {
    return downloadChart(this, filename, 'svg');
  }

  async exportPng(filename = 'rating_chart') {
    return downloadChart(this, filename, 'png');
  }
}


// =============================================================================
// 月度对比多维可视化引擎 (ComparisonChartRenderer)
// =============================================================================
function signedNumber(value) {
  return value > 0 ? `+${value}` : String(value);
}

class ComparisonChartRenderer {
  constructor(container, options = {}) {
    this.container = container;
    this.options = Object.assign({
      topN: 15,
      activeSubChart: 'all', // 'all' | 'movers' | 'scatter' | 'distribution'
      theme: null
    }, options);
    this.compareData = null;
  }

  _colors() {
    return getThemeColors(this.options.theme);
  }

  setData(compareData) {
    if (compareData === this.compareData) return;
    this.compareData = compareData;
    this.render();
  }

  setOptions(opts) {
    Object.assign(this.options, opts);
    this.render();
  }

  render() {
    if (!this.container) return;
    this.container.innerHTML = '';
    if (!this.compareData) return;

    const data = this.compareData;
    const categories = data.categories || {};
    const upList = categories.up || [];
    const downList = categories.down || [];
    const topN = this.options.topN || 15;

    const wrap = document.createElement('div');
    wrap.className = 'compare-charts-dashboard';

    // 顶部控制条
    wrap.innerHTML = `
      <div class="compare-charts-header">
        <div class="compare-charts-title">
          <h4>${iconSvg('chart', 16)} 月度对比 [${escapeXml(data.base_month_str)} → ${escapeXml(data.target_month_str)}]</h4>
          <span class="compare-charts-sub">对比棋手共 ${data.summary?.total_players_compared || 0} 人</span>
        </div>
        <div class="compare-charts-toolbar">
          <label>Top 榜单规模:
            <select id="selCompareTopN" class="ratings-select">
              <option value="10" ${topN === 10 ? 'selected' : ''}>Top 10</option>
              <option value="15" ${topN === 15 ? 'selected' : ''}>Top 15</option>
              <option value="20" ${topN === 20 ? 'selected' : ''}>Top 20</option>
              <option value="30" ${topN === 30 ? 'selected' : ''}>Top 30</option>
            </select>
          </label>
          <div class="view-toggle-group">
            <button class="view-toggle-btn ${this.options.activeSubChart === 'all' ? 'active' : ''}" data-sub="all" type="button">全部三图</button>
            <button class="view-toggle-btn ${this.options.activeSubChart === 'movers' ? 'active' : ''}" data-sub="movers" type="button">涨跌排行</button>
            <button class="view-toggle-btn ${this.options.activeSubChart === 'scatter' ? 'active' : ''}" data-sub="scatter" type="button">前后散点</button>
            <button class="view-toggle-btn ${this.options.activeSubChart === 'distribution' ? 'active' : ''}" data-sub="distribution" type="button">变动分布</button>
          </div>
          <button class="btn btn-sm" id="btnExportComparePng">${iconSvg('download', 14)} 导出 PNG</button>
          <button class="btn btn-sm" id="btnExportCompareSvg">${iconSvg('download', 14)} 导出 SVG</button>
        </div>
      </div>
      <div class="compare-charts-grid" id="compareChartsGrid"></div>
    `;

    this.container.appendChild(wrap);

    const grid = wrap.querySelector('#compareChartsGrid');

    // 绑定控制器
    wrap.querySelector('#selCompareTopN').onchange = (e) => {
      this.options.topN = parseInt(e.target.value, 10);
      this.render();
    };

    wrap.querySelectorAll('.view-toggle-btn').forEach(btn => {
      btn.onclick = () => {
        this.options.activeSubChart = btn.dataset.sub;
        this.render();
      };
    });

    wrap.querySelector('#btnExportComparePng').onclick = () => {
      this.exportPng(`${data.system_id || 'ratings'}_月度对比全景图_${data.base_month_key}_${data.target_month_key}`);
    };
    wrap.querySelector('#btnExportCompareSvg').onclick = () => {
      this.exportSvg(`${data.system_id || 'ratings'}_月度对比全景图_${data.base_month_key}_${data.target_month_key}`);
    };

    const sub = this.options.activeSubChart;

    if (sub === 'all' || sub === 'movers') {
      grid.appendChild(this._buildMoversCard(upList, downList, topN));
    }
    if (sub === 'all' || sub === 'scatter') {
      grid.appendChild(this._buildScatterCard(data));
    }
    if (sub === 'all' || sub === 'distribution') {
      grid.appendChild(this._buildDistributionCard(data));
    }
  }

  _svgEl(tag, attrs = {}, text = null) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    });
    if (text !== null) el.textContent = text;
    return el;
  }

  _card(kind, title, controls = '') {
    const card = document.createElement('section');
    card.className = 'ratings-card compare-chart-card';
    card.innerHTML = `
      <div class="ratings-card-header compare-chart-heading">
        <h4>${escapeXml(title)}</h4>
        ${controls}
      </div>
      <div class="compare-chart-body"></div>`;
    card.dataset.chart = kind;
    return card;
  }

  _canvas(card, width, height, subtitle = '') {
    const title = card.querySelector('h4').textContent;
    const colors = this._colors();
    const svg = this._svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'ratings-chart-svg',
      'data-compare-chart': card.dataset.chart,
      'data-export-title': title,
      'data-export-subtitle': subtitle,
      fill: colors.textMuted,
      role: 'group',
      'aria-label': subtitle ? `${title} · ${subtitle}` : title
    });
    svg.appendChild(this._svgEl('rect', {class: 'chart-bg-rect', width, height, fill: colors.bg, rx: 8}));
    card.querySelector('.compare-chart-body').appendChild(svg);
    return svg;
  }

  _text(parent, x, y, text, attrs = {}) {
    return parent.appendChild(this._svgEl('text', {
      x, y, fill: 'inherit', 'font-size': 12, 'text-anchor': 'middle', ...attrs
    }, text));
  }

  _activate(group, row, label) {
    group.appendChild(this._svgEl('title', {}, label));
    if (!this.options.onPlayerClick) return;
    group.classList.add('compare-chart-player');
    group.setAttribute('tabindex', '0');
    group.setAttribute('role', 'button');
    group.setAttribute('aria-label', label);
    group.onclick = () => this.options.onPlayerClick(row.player_clean);
    group.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        group.onclick();
      }
    };
  }

  _playerSummary(row) {
    const rating = value => Number.isFinite(value) ? value.toFixed(1) : '—';
    const rank = Number.isFinite(row.rank_diff) ? signedNumber(row.rank_diff) : '—';
    return `${row.player_clean} · 基准 ${rating(row.base_rating)} → 目标 ${rating(row.target_rating)} · Δ ${signedNumber(row.rating_diff)} · 名次变动 ${rank}`;
  }

  _buildMoversCard(upList, downList, topN) {
    const colors = this._colors();
    const card = this._card('movers', `Top ${topN} 涨跌榜`);
    const rising = upList.slice().sort((a, b) => b.rating_diff - a.rating_diff).slice(0, topN);
    const falling = downList.slice().sort((a, b) => a.rating_diff - b.rating_diff).slice(0, topN);
    const rows = Math.max(rising.length, falling.length);
    const height = Math.max(142, 84 + rows * 34);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '650 12px ' + getComputedStyle(this.container).fontFamily;
    const nameWidth = Math.max(142, ...[...rising, ...falling].map(row => Math.ceil(ctx.measureText(row.player_clean).width) + 12));
    const columnWidth = 460 + nameWidth - 142;
    const svg = this._canvas(card, columnWidth * 2, height, `涨幅与跌幅各取前 ${topN} 位`);
    const extent = [...rising, ...falling].reduce((max, row) => Math.max(max, Math.abs(row.rating_diff)), 1);
    const ticks = buildNiceLinearTicks(0, extent, 3);
    const scale = value => Math.abs(value) / ticks.at(-1) * 219;
    const top = 40;
    const bottom = height - 25;

    for (const [index, items, color, direction, name] of [
      [0, rising, colors.up, 1, '涨幅'], [1, falling, colors.down, -1, '跌幅']
    ]) {
      const left = 22 + index * columnWidth;
      const start = left + nameWidth;
      this._text(svg, left, 25, `${name} Top ${topN}`, {'text-anchor': 'start', fill: color, 'font-weight': 700, 'font-size': 15});
      ticks.forEach(tick => {
        const x = start + scale(tick);
        svg.appendChild(this._svgEl('line', {x1: x, x2: x, y1: top, y2: bottom, stroke: tick === 0 ? colors.axis : colors.gridDashed}));
        this._text(svg, x, height - 8, signedNumber(tick * direction));
      });
      if (!items.length) this._text(svg, start + 100, top + 23, '无记录');
      items.forEach((row, i) => {
        const y = top + i * 34 + 15;
        const width = scale(row.rating_diff);
        const group = this._svgEl('g');
        group.appendChild(this._svgEl('rect', {x: left - 3, y: y - 14, width: columnWidth - 28, height: 32, fill: 'transparent'}));
        group.appendChild(this._svgEl('rect', {class: 'compare-mover-bar', x: start, y: y - 8, width, height: 14, rx: 3, fill: color}));
        this._text(group, left, y - 1, row.player_clean, {'text-anchor': 'start', fill: colors.text, 'font-weight': 650});
        const context = [
          Number.isFinite(row.target_rank) ? `#${row.target_rank}` : '',
          Number.isFinite(row.target_rating) ? row.target_rating.toFixed(1) : ''
        ].filter(Boolean).join(' · ');
        this._text(group, left, y + 12, context, {'text-anchor': 'start', 'font-size': 10});
        this._text(group, start + width + 7, y + 3, signedNumber(row.rating_diff), {
          'text-anchor': 'start', fill: color, 'font-weight': 650
        });
        this._activate(group, row, this._playerSummary(row));
        svg.appendChild(group);
      });
    }
    return card;
  }

  _buildScatterCard(data) {
    const diagonal = this.options.scatterMode === 'diagonal';
    const colors = this._colors();
    const card = this._card('scatter', '前后等级分散点图', `
      <div class="view-toggle-group" role="group" aria-label="散点图视图">
        <button type="button" class="view-toggle-btn${diagonal ? '' : ' active'}" data-scatter-mode="delta" aria-pressed="${!diagonal}">差值视图</button>
        <button type="button" class="view-toggle-btn${diagonal ? ' active' : ''}" data-scatter-mode="diagonal" aria-pressed="${diagonal}">45°对角线</button>
      </div>`);
    card.querySelectorAll('[data-scatter-mode]').forEach(button => {
      button.onclick = () => {
        this.options.scatterMode = button.dataset.scatterMode;
        this.render();
        this.container.querySelector(`[data-scatter-mode="${this.options.scatterMode}"]`)?.focus();
      };
    });
    const rows = ['equal', 'up', 'down'].flatMap(key => data.categories?.[key] || []).filter(row =>
      [row.base_rating, row.target_rating, row.rating_diff].every(Number.isFinite));
    const svg = this._canvas(card, 560, 400, diagonal ? '基准等级分 × 目标等级分' : '基准等级分 × 当期分值变化 Δ');
    if (!rows.length) {
      this._text(svg, 280, 200, '无两期均有有效分值的记录');
      return card;
    }
    const plot = {left: diagonal ? 121 : 65, top: 22, width: diagonal ? 322 : 468, height: 322};
    const ratingTicks = ratingAxisTicks(rows.flatMap(row => diagonal ? [row.base_rating, row.target_rating] : [row.base_rating]));
    const diffExtent = rows.reduce((max, row) => Math.max(max, Math.abs(row.rating_diff)), 1);
    const yTicks = diagonal ? ratingTicks : symmetricTicks(diffExtent);
    const x = value => plot.left + (value - ratingTicks[0]) / (ratingTicks.at(-1) - ratingTicks[0]) * plot.width;
    const y = value => plot.top + (yTicks.at(-1) - value) / (yTicks.at(-1) - yTicks[0]) * plot.height;
    const right = plot.left + plot.width;
    const bottom = plot.top + plot.height;

    for (const tick of ratingTicks) {
      const px = x(tick);
      svg.appendChild(this._svgEl('line', {x1: px, x2: px, y1: plot.top, y2: bottom, stroke: colors.grid}));
      this._text(svg, px, bottom + 19, tick);
    }
    for (const tick of yTicks) {
      const py = y(tick);
      svg.appendChild(this._svgEl('line', {x1: plot.left, x2: right, y1: py, y2: py, stroke: colors.grid}));
      this._text(svg, plot.left - 8, py + 4, diagonal ? tick : signedNumber(tick), {'text-anchor': 'end'});
    }
    svg.appendChild(this._svgEl('path', {d: `M ${plot.left} ${plot.top} V ${bottom} H ${right}`, fill: 'none', stroke: colors.axis}));
    svg.appendChild(this._svgEl('line', {
      class: 'compare-scatter-baseline',
      x1: plot.left, x2: right,
      y1: diagonal ? bottom : y(0), y2: diagonal ? plot.top : y(0),
      stroke: colors.zeroLine, 'stroke-dasharray': '5 4', 'pointer-events': 'none'
    }));
    this._text(svg, plot.left + plot.width / 2, 390, '基准等级分');
    const middle = plot.top + plot.height / 2;
    this._text(svg, 14, middle, diagonal ? '目标等级分' : '当期分值变化 Δ', {transform: `rotate(-90 14 ${middle})`});

    const labels = [];
    const extremes = new Set([
      ...rows.filter(row => row.rating_diff > 0).sort((a, b) => b.rating_diff - a.rating_diff).slice(0, 3),
      ...rows.filter(row => row.rating_diff < 0).sort((a, b) => a.rating_diff - b.rating_diff).slice(0, 3)
    ]);
    for (const row of rows) {
      const cx = x(row.base_rating);
      const cy = y(diagonal ? row.target_rating : row.rating_diff);
      const color = row.rating_diff === 0 ? colors.neutral : row.rating_diff > 0 ? colors.up : colors.down;
      const group = this._svgEl('g');
      group.appendChild(this._svgEl('circle', {cx, cy, r: 8, fill: 'transparent'}));
      group.appendChild(this._svgEl('circle', {
        cx, cy, r: row.rating_diff === 0 ? 1.7 : extremes.has(row) ? 4.5 : 3,
        fill: color, 'fill-opacity': row.rating_diff === 0 ? 0.35 : 0.85
      }));
      this._activate(group, row, this._playerSummary(row));
      svg.appendChild(group);
      if (!diagonal && extremes.has(row)) {
        labels.push({x: cx, anchorY: cy, text: row.player_clean, color, preferAbove: row.rating_diff > 0, offset: 12});
      }
    }
    placePointLabels(svg, labels, plot, {fontSize: 12, keepAll: true, leaderColor: colors.textMuted});
    return card;
  }

  _buildDistributionCard(data) {
    const categories = data.categories || {};
    const include = Boolean(this.options.includeEqual);
    const equalCount = (categories.equal || []).length;
    const omitted = !include && equalCount > 0 ? `不含 ${equalCount} 名持平棋手` : '';
    const card = this._card('distribution', '等级分变动分布', `
      <label class="compare-chart-option">
        <input type="checkbox" id="chkCompareIncludeEqual"${include ? ' checked' : ''}> 包含持平
        ${omitted ? `<span class="compare-charts-sub">${omitted}</span>` : ''}
      </label>`);
    card.querySelector('input').onchange = event => {
      this.options.includeEqual = event.target.checked;
      this.render();
      this.container.querySelector('#chkCompareIncludeEqual')?.focus();
    };

    const colors = this._colors();
    const bins = [
      ['<−20', d => d < -20, colors.down],
      ['−20 至 <−10', d => d >= -20 && d < -10, colors.down],
      ['−10 至 <−5', d => d >= -10 && d < -5, colors.down],
      ['−5 至 <0', d => d >= -5 && d < 0, colors.down],
      ...(include ? [['持平 (0)', d => d === 0, colors.neutral]] : []),
      ['>0 至 +5', d => d > 0 && d <= 5, colors.up],
      ['>+5 至 +10', d => d > 5 && d <= 10, colors.up],
      ['>+10 至 +20', d => d > 10 && d <= 20, colors.up],
      ['>+20', d => d > 20, colors.up]
    ];
    const diffs = ['up', 'down', ...(include ? ['equal'] : [])].flatMap(key => categories[key] || [])
      .map(row => row.rating_diff).filter(Number.isFinite);
    const counts = bins.map(([, contains]) => diffs.filter(contains).length);
    const svg = this._canvas(card, 560, 400, omitted || (include ? '包含持平棋手' : ''));
    const left = 48;
    const right = 546;
    const top = 25;
    const bottom = 339;
    const ticks = buildNiceLinearTicks(0, Math.max(4, ...counts), 4);
    const y = count => bottom - (bottom - top) * count / ticks.at(-1);
    const barStep = (right - left) / bins.length;
    for (const tick of ticks) {
      const py = y(tick);
      svg.appendChild(this._svgEl('line', {x1: left, x2: right, y1: py, y2: py, stroke: tick === 0 ? colors.axis : colors.gridDashed}));
      this._text(svg, left - 7, py + 4, tick, {'text-anchor': 'end'});
    }
    const middle = (top + bottom) / 2;
    this._text(svg, 12, middle, '棋手人数', {transform: `rotate(-90 12 ${middle})`});
    bins.forEach(([label, , color], index) => {
      const x = left + (index + 0.5) * barStep;
      const count = counts[index];
      const py = y(count);
      const bar = this._svgEl('rect', {
        x: x - barStep * 0.34, y: py, width: barStep * 0.68, height: bottom - py, rx: 3, fill: color, 'data-bin-count': count
      });
      bar.appendChild(this._svgEl('title', {}, `${label} · ${count} 人`));
      svg.appendChild(bar);
      if (count) this._text(svg, x, py - 6, count, {fill: colors.text});
      const parts = label.split(' 至 ');
      const tickLabel = this._text(svg, x, bottom + 17, '', {'font-size': 9, 'data-bin-label': label});
      if (parts.length === 2) {
        tickLabel.appendChild(this._svgEl('tspan', {x, dy: 0}, parts[0] + ' 至'));
        tickLabel.appendChild(this._svgEl('tspan', {x, dy: 11}, parts[1]));
      } else {
        tickLabel.textContent = label;
      }
    });
    if (!diffs.length) this._text(svg, (left + right) / 2, middle, '无分值变动记录');
    return card;
  }

  _buildExportableSvg() {
    const svgs = [...this.container.querySelectorAll('svg[data-compare-chart]')];
    if (!svgs.length) return null;
    const colors = this._colors();
    const padding = 22;
    const gap = 18;
    const heading = 48;
    const caption = 43;
    const panels = svgs.map(svg => ({
      svg, width: svg.viewBox.baseVal.width, height: svg.viewBox.baseVal.height + caption
    }));
    const rows = panels.length === 3 ? [panels.slice(0, 1), panels.slice(1)] : [panels];
    const rowWidth = row => row.reduce((sum, panel) => sum + panel.width, 0) + gap * (row.length - 1);
    const width = Math.max(...rows.map(rowWidth)) + padding * 2;
    const height = heading + rows.reduce((sum, row) => sum + Math.max(...row.map(panel => panel.height)) + gap, 0) + padding;
    const composite = this._svgEl('svg', {xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${width} ${height}`, width, height, fill: colors.textMuted});
    composite.style.fontFamily = getComputedStyle(svgs[0]).fontFamily;
    const bgRect = this._svgEl('rect', {width, height, fill: colors.bg});
    composite.appendChild(bgRect);
    const data = this.compareData;
    this._text(composite, width / 2, 29, `月度对比 · ${data.base_month_str} → ${data.target_month_str}`, {
      fill: colors.text, 'font-size': 18, 'font-weight': 700
    });
    let y = heading;
    for (const row of rows) {
      let x = (width - rowWidth(row)) / 2;
      for (const panel of row) {
        const {svg} = panel;
        const group = this._svgEl('g', {transform: `translate(${x} ${y})`});
        this._text(group, panel.width / 2, 17, svg.dataset.exportTitle, {fill: colors.text, 'font-size': 15, 'font-weight': 700});
        if (svg.dataset.exportSubtitle) this._text(group, panel.width / 2, 35, svg.dataset.exportSubtitle);
        const drawing = this._svgEl('g', {transform: `translate(0 ${caption})`});
        for (const child of svg.children) drawing.appendChild(child.cloneNode(true));
        drawing.querySelectorAll('[tabindex], [role="button"]').forEach(element => {
          for (const attribute of ['tabindex', 'role', 'aria-label']) element.removeAttribute(attribute);
        });
        group.appendChild(drawing);
        composite.appendChild(group);
        x += panel.width + gap;
      }
      y += Math.max(...row.map(panel => panel.height)) + gap;
    }
    let finalHeight = height;
    const wm = window.GoViewerExportWatermark?.appendSvgWatermark?.(composite, {
      vx: 0, vy: 0, vw: width, vh: height,
      bgRect,
      theme: colors.isDark ? 'dark' : 'light',
      color: colors.textMuted,
      borderColor: colors.gridDashed,
    });
    if (wm) finalHeight = wm.vh;
    return {svgString: new XMLSerializer().serializeToString(composite), width, height: finalHeight};
  }

  async exportSvg(filename = 'compare_charts') {
    return downloadChart(this, filename, 'svg');
  }

  async exportPng(filename = 'compare_charts') {
    return downloadChart(this, filename, 'png');
  }
}

window.GoViewerRatingsChart = {
  MODES,
  PALETTE,
  RatingChartRenderer,
  ComparisonChartRenderer,
  create: (container, options) => new RatingChartRenderer(container, options),
  createComparison: (container, options) => new ComparisonChartRenderer(container, options),
  buildTimeLabels,
  extractMonthKey,
  plotTimeKey,
  buildSplinePath,
  getPlayerColors,
  getPlayerDashes,
  cyclePlayerColor,
  iconSvg
};

})();
