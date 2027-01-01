/* Self-contained bracket snapshots, including file:// use. */
(function () {
  const embeddedFontUrlCache = new Map();
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('asset read failed'));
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
  async function affiliationNotes(data, canvas) {
    const flags = window.GoViewerFlags;
    if (!flags || !data?.rounds) return [];
    const basis = flags.getBasis?.();
    if (basis === 'hidden') return [];
    const associationMode = basis === 'association';
    const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const playerIds = new Set([...canvas.querySelectorAll('[data-player-id]')].filter(visible).map(el => el.dataset.playerId).filter(Boolean));
    const matchIds = new Set([...canvas.querySelectorAll('[data-match-id], [data-final-game-id]')].filter(visible)
      .map(el => el.dataset.matchId || el.dataset.finalGameId).filter(Boolean));
    const games = data.rounds.flatMap(round => round.matches || []).filter(game => matchIds.has(game.id))
      .map(game => ({game, when: flags.dateBounds(game.date)}));
    const players = new Map();
    const histories = new Map();
    const datedIds = new Set();
    for (const {game, when} of games) {
      for (const player of [game.black_player, game.white_player, game.participant_1, game.participant_2]) {
        if (player?.id && playerIds.has(player.id)) {
          players.set(player.id, player);
          if (Array.isArray(player.affiliations)) histories.set(player.id, player.affiliations);
          if (when) datedIds.add(player.id);
        }
      }
    }
    const needsHistory = [...players.values()].filter(player =>
      datedIds.has(player.id) && !histories.has(player.id));
    let cursor = 0;
    async function loadHistory() {
      while (cursor < needsHistory.length) {
        const player = needsHistory[cursor++];
        if (histories.has(player.id) || !window.GoStatsDataClient?.player) continue;
        try {
          const profile = await window.GoStatsDataClient.player(player.id, {page_size: 1});
          if (Array.isArray(profile?.player?.affiliations)) histories.set(player.id, profile.player.affiliations);
        } catch (_) { /* 离线导出仍可使用对局自身的棋院信息。 */ }
      }
    }
    await Promise.all(Array.from({length: Math.min(8, needsHistory.length)}, loadHistory));
    const notes = new Map();
    for (const {game, when} of games) {
      for (const participant of [game.black_player, game.white_player, game.participant_1, game.participant_2]) {
        if (!participant?.id || !playerIds.has(participant.id)) continue;
        const player = participant;
        const represented = flags.representation?.(player, game);
        if (represented) {
          const shown = flags.info(represented.country).name;
          notes.set(player.id + ':representation', `${player.name_zh}本届代表${shown}出战，图中显示参赛代表旗。`);
          continue;
        }
        const country = flags.normalize(player.nationality);
        const nation = flags.info(country);
        if (!country || nation.name === '—' || nation.name === country) continue;
        const explicit = game.black_player?.id === player.id ? game.black_association
          : game.white_player?.id === player.id ? game.white_association : '';
        const affiliations = player.affiliations || histories.get(player.id);
        const dated = flags.datedAssociations(affiliations, when);
        // 旧导入在调整黑白棋手时可能遗漏棋院字段，单独的对局棋院不能证明归属。
        // 有可确认的同期沿革时优先采用；否则仅使用与棋手档案相互印证的对局棋院。
        const current = String(player.default_kiin || '').trim();
        const recorded = String(explicit || '').trim();
        const associations = associationMode
          ? dated.length ? dated : recorded ? [recorded] : []
          : dated.length ? dated : (recorded && recorded === current ? [recorded] : []);
        const shownCountry = associationMode
          ? flags.playerCountry({...player, affiliations}, game, when)
          : '';
        for (const association of associations) {
          const kiinCountry = flags.associationCountry(association);
          if (!kiinCountry || kiinCountry === country) continue;
          if (associationMode && kiinCountry !== shownCountry) continue;
          const name = player.name_zh || '';
          if (!name) continue;
          const displayed = associationMode ? `所属棋院（${association}）` : `原籍（${nation.name}）`;
          const note = `${name}原籍（${nation.name}）与所属棋院（${association}）不一致，晋级图中表示的是其${displayed}。`;
          notes.set(`${player.id}\u0000${country}\u0000${association}`, note);
        }
      }
    }
    return [...notes.values()];
  }
  if (!document.getElementById('exportDialog')) return;
  const {copyElementStyle} = window.GoViewerExportStyle;
  const escape = window.GoViewerModel.escape;
  const dialog = document.getElementById('exportDialog'), status = document.getElementById('exportStatus');
  const pngButton = document.getElementById('btnExportPng'), svgButton = document.getElementById('btnExportSvg');
  const headerStyle = document.getElementById('exportHeaderStyle');
  const omitNote = document.getElementById('exportOmitNote');
  const omitNoteHint = document.getElementById('exportOmitNoteHint');
  const showAffiliationNotes = document.getElementById('exportShowAffiliationNotes');
  // Public exports never opt into internal numbering, even with older saved settings.
  const publicMode = Boolean(window.GoStatsDataClient?.isPublic);
  const showRoundNumber = publicMode ? null : document.getElementById('exportShowRoundNumber');
  const showRoundNumberHint = document.getElementById('exportShowRoundNumberHint');
  const showMatchNumber = publicMode ? null : document.getElementById('exportShowMatchNumber');
  const showMatchNumberHint = document.getElementById('exportShowMatchNumberHint');
  const showSeriesDates = document.getElementById('exportShowSeriesDates');
  const showSeriesDatesHint = document.getElementById('exportShowSeriesDatesHint');
  const orientationField = document.getElementById('exportOrientationField');
  const exportOrientation = document.getElementById('exportOrientation');
  const exportOrientationHint = document.getElementById('exportOrientationHint');
  const exportScale = document.getElementById('exportScale');
  const exportScaleHint = document.getElementById('exportScaleHint');
  const scopeField = document.getElementById('exportScopeField');
  const scopeSelect = document.getElementById('exportScope');
  const nongshimDetailField = document.getElementById('exportNongshimDetailField');
  const showNongshimDetail = document.getElementById('exportShowNongshimDetail');
  const showNongshimDetailHint = document.getElementById('exportShowNongshimDetailHint');
  const teamGridField = document.getElementById('exportTeamGridField');
  const teamGridSelect = document.getElementById('exportTeamGrid');
  const teamGridHint = document.getElementById('exportTeamGridHint');
  const HEADER_STYLE_KEY = 'go_bracket_export_header_style_v1';
  const SCOPE_KEY = 'go_bracket_export_scope_v1';
  const ORIENTATION_KEY = 'go_bracket_export_orientation_v1';
  const SCALE_KEY = 'go_bracket_export_scale_v1';
  const OMIT_NOTE_KEY = 'go_bracket_export_omit_note_v1';
  const SHOW_ROUND_NUMBER_KEY = 'go_bracket_export_show_round_number_v1';
  const SHOW_MATCH_NUMBER_KEY = 'go_bracket_export_show_match_number_v1';
  const SHOW_SERIES_DATES_KEY = 'go_bracket_export_show_series_dates_v1';
  const NONGSHIM_DETAIL_KEY = 'go_bracket_export_nongshim_detail_v1';
  const TEAM_GRID_KEY = 'go_bracket_export_team_grid_v1';
  let busy = false;
  function updateOrientationHint() {
    if (!exportOrientation || !exportOrientationHint) return;
    exportOrientationHint.textContent = exportOrientation.value === 'horizontal'
      ? '导出时临时切为横版（自左向右），不影响当前页面视图。'
      : exportOrientation.value === 'vertical'
      ? '导出时临时切为竖版（自上而下），不影响当前页面视图。'
      : '导出时按当前页面排布方向生成。';
  }
  function updateScaleHint() {
    if (!exportScale || !exportScaleHint) return;
    const val = Number(exportScale.value) || 2;
    exportScaleHint.textContent = val >= 3
      ? '3× 超清适合打印大图；超过浏览器限制时自动等比收敛。'
      : val === 1
      ? '1× 标准尺寸，文件体积更小、生成更快。'
      : '2× 高清适合日常浏览与分享。';
  }
  try {
    const saved = localStorage.getItem(HEADER_STYLE_KEY);
    if (saved === 'compact' || saved === 'web') headerStyle.value = saved;
    if (omitNote) omitNote.checked = localStorage.getItem(OMIT_NOTE_KEY) === '1';
    if (scopeSelect && localStorage.getItem(SCOPE_KEY) === 'knockout') scopeSelect.value = 'knockout';
    const savedOrient = localStorage.getItem(ORIENTATION_KEY);
    if (exportOrientation && (savedOrient === 'current' || savedOrient === 'horizontal' || savedOrient === 'vertical')) {
      exportOrientation.value = savedOrient;
    }
    const savedScale = localStorage.getItem(SCALE_KEY);
    if (exportScale && (savedScale === '1' || savedScale === '2' || savedScale === '3')) {
      exportScale.value = savedScale;
    }
  } catch (_) { /* Export also works when local storage is unavailable. */ }
  updateOrientationHint();
  updateScaleHint();
  exportOrientation?.addEventListener('change', () => {
    updateOrientationHint();
    try { localStorage.setItem(ORIENTATION_KEY, exportOrientation.value); } catch (_) {}
  });
  exportScale?.addEventListener('change', () => {
    updateScaleHint();
    const key = frameSelect.value;
    perFrameScale[key] = exportScale.value;
    try { localStorage.setItem(key === 'original' ? SCALE_KEY : SCALE_KEY+'_'+key, exportScale.value); } catch (_) {}
  });
  function showOption(input, hint, visible) {
    if (input) input.closest('label').hidden = !visible;
    if (hint) hint.hidden = !visible;
  }
  function seriesDatesEnabled() {
    return Boolean(showSeriesDates?.checked && !showSeriesDates.closest('label').hidden);
  }
  function updateHeaderStyle() {
    const isWeb = headerStyle.value === 'web';
    document.getElementById('exportHeaderStyleHint').textContent = isWeb
      ? '保留网页标题、赛事分类与资料标签。'
      : '包含赛事名称、冠亚军、比分与比赛资料。';
    if (omitNote) omitNote.disabled = busy || !isWeb;
    showOption(omitNote, omitNoteHint, isWeb);
    if (omitNoteHint) omitNoteHint.textContent = isWeb
      ? '隐藏标题与赛事标签下方的说明文字。'
      : '仅适用于网页版标题。';
    if (document.getElementById('exportFrame').value !== 'original') {
      document.getElementById('exportHeaderStyleHint').textContent = isWeb
        ? '将赛期、规则和说明另排一页。' : '显示赛事名称、轮次和赛况。';
      if (omitNoteHint) omitNoteHint.textContent = '仅适用于赛事资料页。';
    }
  }
  headerStyle.addEventListener('change', () => {
    updateHeaderStyle();
    try { localStorage.setItem(HEADER_STYLE_KEY, headerStyle.value); } catch (_) {}
  });
  omitNote?.addEventListener('change', () => {
    try { localStorage.setItem(OMIT_NOTE_KEY, omitNote.checked ? '1' : '0'); } catch (_) {}
  });
  function teamGridLayouts(count) {
    const layouts = [];
    const seenCols = new Set();
    for (let rows = 1; rows <= count; rows += 1) {
      const cols = Math.ceil(count / rows);
      if (seenCols.has(cols)) continue;
      seenCols.add(cols);
      layouts.push({rows: Math.ceil(count / cols), cols});
    }
    return layouts;
  }
  function updateTeamGridHint(count) {
    if (!teamGridSelect || !teamGridHint) return;
    const cols = Number(teamGridSelect.value);
    if (Number.isInteger(cols) && cols >= 1 && count > 1) {
      const rows = Math.ceil(count / cols);
      teamGridHint.textContent = `导出时按 ${rows} 行 ${cols} 列排列本轮 ${count} 场对阵，不影响当前页面视图。`;
    } else {
      teamGridHint.textContent = '导出默认最多两列，不受当前页面宽度影响。';
    }
  }
  function syncTeamGridOptions(count) {
    if (!teamGridField || !teamGridSelect) return;
    if (count <= 1) {
      teamGridField.hidden = true;
      return;
    }
    teamGridField.hidden = false;
    const layouts = teamGridLayouts(count);
    teamGridSelect.replaceChildren(new Option('自动排布', 'auto'));
    for (const {rows, cols} of layouts) {
      teamGridSelect.add(new Option(`${rows} × ${cols}（${rows}行${cols}列）`, String(cols)));
    }
    let saved = 'auto';
    try { saved = localStorage.getItem(TEAM_GRID_KEY) || 'auto'; } catch (_) {}
    const validValues = new Set(['auto', ...layouts.map(item => String(item.cols))]);
    teamGridSelect.value = validValues.has(saved) ? saved : 'auto';
    updateTeamGridHint(count);
  }
  teamGridSelect?.addEventListener('change', () => {
    updateTeamGridHint(exportUiKinds().teamTieCount);
    try { localStorage.setItem(TEAM_GRID_KEY, teamGridSelect.value); } catch (_) {}
  });
  function exportUiKinds() {
    const isGroupDouble = Boolean(document.querySelector('#canvas .group-double-section'));
    const isLeague = Boolean(document.querySelector('#canvas .league-results'));
    const hasKnockout = Boolean(document.querySelector('#canvas .stage-knockout, #canvas .league-knockout'));
    const isNongshimLanes = Boolean(document.querySelector('#canvas .nongshim-bracket[data-nongshim-layout="lanes"]'));
    const teamTieCount = document.querySelectorAll('#canvas .team-results[data-team-view="round"] .team-ties-grid > .team-tie').length;
    return {isGroupDouble, isLeague, hasKnockout, isNongshimLanes, teamTieCount};
  }
  function syncScopeOptions(kinds = exportUiKinds()) {
    if (nongshimDetailField) nongshimDetailField.hidden = !kinds.isNongshimLanes;
    syncTeamGridOptions(kinds.teamTieCount);
    const canvas = document.getElementById('canvas');
    const team = canvas.querySelector('.team-results');
    showOption(showAffiliationNotes, null, window.GoViewerFlags?.getBasis?.() !== 'hidden' &&
      canvas.querySelector('[data-player-id]') && canvas.querySelector('[data-match-id], [data-final-game-id]'));
    showOption(showSeriesDates, showSeriesDatesHint, !team &&
      Boolean(canvas.querySelector('.series-outcome-date, .series-game-date')));
    showOption(showRoundNumber, showRoundNumberHint, !team || team.querySelector('[data-object-table="rounds"][data-object-id]'));
    showOption(showMatchNumber, showMatchNumberHint, !team || team.querySelector('[data-match-id]'));
    if (!scopeField || !scopeSelect) return;
    scopeField.hidden = !((kinds.isGroupDouble || kinds.isLeague) && kinds.hasKnockout);
    const optAll = scopeSelect.querySelector('option[value="all"]');
    const optKo = scopeSelect.querySelector('option[value="knockout"]');
    const scopeHint = document.getElementById('exportScopeHint');
    if (kinds.isGroupDouble) {
      if (optAll) optAll.textContent = '完整赛程（小组双败 + 淘汰赛）';
      if (optKo) optKo.textContent = '仅单败淘汰赛段';
      if (scopeHint) {
        scopeHint.textContent = scopeSelect.value === 'knockout'
          ? '仅导出单败淘汰赛段，并保留首轮小组来源角标。'
          : '上方按小组双败网格排列，下方接单败淘汰树。';
      }
    } else {
      if (optAll) optAll.textContent = '循环圈分组与淘汰赛';
      if (optKo) optKo.textContent = '仅淘汰赛';
      if (scopeHint) {
        scopeHint.textContent = scopeSelect.value === 'knockout'
          ? '仅导出淘汰赛及名次赛部分。'
          : '全部循环圈分组自上而下排列。';
      }
    }
  }
  scopeSelect?.addEventListener('change', () => {
    syncScopeOptions();
    try { localStorage.setItem(SCOPE_KEY, scopeSelect.value); } catch (_) {}
  });
  updateHeaderStyle();
  function bindToggle(checkbox, hintEl, storageKey, checkedHint, uncheckedHint, defaultChecked = false) {
    if (!checkbox) return;
    try {
      const saved = localStorage.getItem(storageKey);
      checkbox.checked = saved === null ? defaultChecked : saved === '1';
    } catch (_) {
      checkbox.checked = defaultChecked;
    }
    const syncHint = () => {
      if (hintEl) hintEl.textContent = checkbox.checked ? checkedHint : uncheckedHint;
    };
    checkbox.addEventListener('change', () => {
      syncHint();
      try { localStorage.setItem(storageKey, checkbox.checked ? '1' : '0'); } catch (_) {}
    });
    syncHint();
  }
  bindToggle(showRoundNumber, showRoundNumberHint, SHOW_ROUND_NUMBER_KEY, '导出结果保留赛段编号。', '导出结果不显示赛段编号。');
  bindToggle(showMatchNumber, showMatchNumberHint, SHOW_MATCH_NUMBER_KEY, '导出结果保留对局编号。', '导出结果不显示对局编号。');
  bindToggle(showSeriesDates, showSeriesDatesHint, SHOW_SERIES_DATES_KEY, '导出结果在番棋符号下方显示每局日期。', '导出结果不显示番棋逐局日期。');
  bindToggle(showNongshimDetail, showNongshimDetailHint, NONGSHIM_DETAIL_KEY, '在泳道进程图下方保留紧凑逐局明细表。', '仅导出阵容与擂台进程图，省略下方逐局明细表。', true);
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  function copyStyled(source, copy) {
    if (source.hasAttribute('data-numbering-title')) {
      const showNumber = source.dataset.objectTable === 'rounds' ? showRoundNumber?.checked : showMatchNumber?.checked;
      window.GoNumbering?.applyTitle(source, copy, showNumber);
    }
    copyElementStyle(source, copy, true);
    if (source.matches('.wiki-details-caption, .series-details, .series-actions, .finals-actions, .match-card .match-details-btn, .draw-unit-actions, .team-controls, .team-nav, .team-results [data-team-action], .league-controls, .edit-only, .group-double-toggle')) {
      if (source.closest('#canvas[data-redraw-tree="true"]')) copy.style.visibility = 'hidden';
      else copy.style.display = 'none';
    }
    if (source.matches('.result-badge')) copy.textContent = source.textContent.replace(/ · 详情$/, '');
    // “出线”等文字徽标按内容自适应：导出环境字体度量不同，固定宽高会挤到文字换行溢出框外。
    else if (source.matches('.league-qualified')) Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none'});
    else [...source.children].forEach((child, i) => copyStyled(child, copy.children[i]));
    // 双败赛程中的日期在静态图里不带“详情”；让日期宽度随导出字体自适应。
    if (source.matches('.league-double-detail')) Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none', whiteSpace: 'nowrap'});
    if (source.matches('.finals-champion-name, .series-game-winner-name')) {
      Object.assign(copy.style, {width: 'auto', flex: '1 1 auto', minWidth: '0', maxWidth: 'none'});
    } else if (source.matches('.finals-champion-label, .finals-award-badge, .finals-runner-label, .series-mark-text, .origin-group-badge, .drop-ref-badge, .group-double-kicker, .group-double-title, .group-double-meta, .gsl-group-badge, .gsl-adv-tag, .gsl-win-tag, .gsl-qual-chip, .gsl-seed-mark, .double-lane-label, .stage-bridge-label')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none', whiteSpace: 'nowrap'});
    } else if (source.matches('.group-double-header')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.group-double-title-group')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none', flexWrap: 'nowrap'});
    } else if (source.matches('.gsl-qualifiers')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', maxWidth: 'none'});
    } else if (source.matches('.gsl-extra-btn')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none', whiteSpace: 'nowrap'});
    } else if (source.matches('.gsl-qual-name, .gsl-match-label, .gsl-match-res')) {
      Object.assign(copy.style, {width: 'auto', whiteSpace: 'nowrap'});
    } else if (source.matches('.nongshim-teams-strip')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minHeight: '0', maxHeight: 'none', gridTemplateRows: 'auto', gridAutoRows: 'auto'});
    } else if (source.matches('.nongshim-bracket, .nongshim-summary, .nongshim-header, .nongshim-header > div, .nongshim-kpis, .nongshim-section, .nongshim-sec-head, .nongshim-sec-title, .nongshim-lanes-card, .nongshim-detail-card, .nongshim-stage, .nongshim-stage-head, .nongshim-legend, .nongshim-team-card, .nongshim-team-head, .nongshim-team-name, .nongshim-roster-pips')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.team-view-title, .nongshim-meta, .nongshim-sec-head > h3, .nongshim-sec-sub, .nongshim-stage-head > *, .nongshim-legend > span, .nongshim-legend-badge, .nongshim-kpi, .nongshim-kpi-player, .nongshim-kpi-tie, .nongshim-team-left, .nongshim-team-score, .nongshim-team-record, .nongshim-roster-pip, .nongshim-roster-rec, .nongshim-rank-badge, .nongshim-champ-badge, .nongshim-out-badge, .nongshim-streak-badge, .nongshim-detail-badge, .nongshim-kifu-btn, .nongshim-lane-tail, .nongshim-lane-void')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none', whiteSpace: 'nowrap'});
    } else if (source.matches('.nongshim-lane-team')) {
      Object.assign(copy.style, {width: 'max-content', minWidth: '0', maxWidth: 'none', flexShrink: '0', whiteSpace: 'nowrap'});
    } else if (source.matches('.nongshim-lane-stage, .nongshim-lane-game, .nongshim-lane-out')) {
      Object.assign(copy.style, {height: 'auto', minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.nongshim-lane-bar')) {
      Object.assign(copy.style, {minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.wiki-pname, .player-name, .player-outcome, .match-date, .match-code, .finals-score, .series-game-result, .series-game-date, .series-game-num, .wiki-date-label, .gsl-player-name')) {
      copy.style.width = 'auto';
    }
    if (source.matches('.nongshim-detail-card, .nongshim-detail')) {
      const width = source.style.width === 'fit-content' ? 'fit-content' : '100%';
      Object.assign(copy.style, {width, maxWidth: '100%', height: 'auto', minHeight: '0'});
    } else if (source.matches('.nongshim-export-detail-grid')) {
      Object.assign(copy.style, {width: '100%', height: 'auto', minHeight: '0'});
      copy.style.gridTemplateColumns = source.style.gridTemplateColumns;
    }
    if (source.matches('.team-ties-grid, .team-games-grid')) {
      Object.assign(copy.style, {height: 'auto', minHeight: '0', maxHeight: 'none', gridTemplateRows: 'auto', gridAutoRows: 'auto'});
    } else if (source.matches('.team-lineup-header')) {
      Object.assign(copy.style, {width: '100%', height: 'auto', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.team-tie, .team-lineup thead, .team-lineup tbody, .team-lineup tr, .team-lineup th, .team-lineup td')) {
      Object.assign(copy.style, {height: 'auto', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.team-lineup-player-inner')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: '100%', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.team-lineup-player .team-player')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', flex: '1 1 auto', minWidth: '0', maxWidth: '100%', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.team-player-name')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', flex: '0 1 auto', minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.team-lineup-detail, .team-lineup-date, .team-lineup-score-num, .current-rank-label, .historical-rank-label, .team-member-role')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none', whiteSpace: 'nowrap'});
    } else if (source.matches('.team-lineup-score')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minHeight: '0', maxHeight: 'none', marginLeft: 'auto', whiteSpace: 'nowrap'});
    } else if (source.matches('.team-lineup-meta, .team-lineup-score-team, .team-lineup-note, .team-round-meta')) {
      Object.assign(copy.style, {width: 'auto', height: 'auto', minHeight: '0', maxHeight: 'none'});
    } else if (source.matches('.league-double-win')) {
      copy.style.marginLeft = 'auto';
    }
    if (source.matches('.stage-bridge')) {
      const makeBridgeLine = pseudo => {
        const ps = getComputedStyle(source, pseudo);
        if (!ps || ps.content === 'none' || ps.display === 'none') return null;
        const line = document.createElement('span');
        line.setAttribute('aria-hidden', 'true');
        Object.assign(line.style, {
          display: 'block',
          flex: '1 1 auto',
          height: ps.height || '1px',
          minWidth: '0',
          borderTop: `${ps.borderTopWidth} ${ps.borderTopStyle} ${ps.borderTopColor}`,
        });
        return line;
      };
      const beforeLine = makeBridgeLine('::before');
      const afterLine = makeBridgeLine('::after');
      if (beforeLine) copy.insertBefore(beforeLine, copy.firstChild);
      if (afterLine) copy.appendChild(afterLine);
    }
    if (source.matches('.team-standing, .team-player-stats, .team-round-directory, .team-table-scroll, .team-board-table tr, .team-board-table td, .team-board-table th, .team-standing .team-scope-note')) {
      Object.assign(copy.style, {height: 'auto', minHeight: '0', maxHeight: 'none'});
    }
    if (source.matches('.team-board-table .team-name-cell, .team-board-table .team-name-zh, .team-board-table .team-name-native')) {
      Object.assign(copy.style, {width: 'auto', maxWidth: 'none', whiteSpace: 'normal', overflowWrap: 'anywhere', textOverflow: 'clip'});
    }
    if (source.tagName === 'TABLE') copy.style.removeProperty('height');
    if (source.matches('.team-table-scroll, .league-table-scroll')) Object.assign(copy.style, {height: 'auto', maxHeight: 'none', maxWidth: 'none', overflow: 'visible'});
    if (source.matches('.league-results, .league-export-group')) Object.assign(copy.style, {height: 'auto', maxHeight: 'none'});
  }
  function appendPrelimLabel(heading, label) {
    const suffix = document.createElement('span');
    suffix.textContent = label;
    const webTitle = heading.querySelector('.banner-edit-title');
    if (webTitle) webTitle.style.display = 'inline-flex';
    Object.assign(heading.style, {display: 'block', whiteSpace: 'normal', overflowWrap: 'anywhere'});
    Object.assign(suffix.style, {
      display: 'inline-block', verticalAlign: 'baseline', marginInlineStart: '0.65em',
      maxWidth: 'calc(100% - 0.65em)', fontSize: '0.85em', fontWeight: '500',
      whiteSpace: 'normal', overflowWrap: 'anywhere',
    });
    heading.append(suffix);
  }

  function webpageHeader(width) {
    const source = document.querySelector('.banner');
    if (!source) throw new Error('网页标题尚未加载，请稍后重试。');
    const header = source.cloneNode(true);
    copyStyled(source, header);
    header.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    const removeSelectors = ['.edition-seq', '.banner-actions', '.banner-podium', '.chip-action', '.edit-only', 'a', '.banner-note-summary'];
    if (omitNote?.checked) removeSelectors.push('.banner-note-toggle', '.chip-note');
    header.querySelectorAll(removeSelectors.join(', ')).forEach(el => el.remove());
    for (const details of header.querySelectorAll('details.banner-note-toggle')) {
      if (omitNote?.checked || !details.hasAttribute('open')) {
        details.remove();
        continue;
      }
      const noteEl = details.querySelector('.chip-note');
      if (noteEl) {
        details.replaceWith(noteEl);
      } else {
        details.remove();
      }
    }
    for (const button of header.querySelectorAll('button')) {
      if (!button.classList.contains('banner-edit-title')) { button.remove(); continue; }
      const title = document.createElement('span');
      title.className = button.className; title.style.cssText = button.style.cssText;
      title.append(...button.childNodes); button.replaceWith(title);
      Object.assign(title.style, {outline: 'none', boxShadow: 'none', borderColor: 'transparent', background: 'transparent'});
    }
    // Reflow the static header at the exported bracket width. Computed pixel
    // widths/heights from the screen must not clip a long title or time limit.
    Object.assign(header.style, {display: 'block', width: width + 'px', minWidth: '0', maxWidth: 'none',
      height: 'auto', minHeight: '0', maxHeight: 'none', margin: '0', overflow: 'visible', boxSizing: 'border-box', flex: 'none'});
    for (const box of header.querySelectorAll('.banner-main, .banner-head, .banner-head-text, .banner-chips, .banner-meta-row, h2, .banner-edit-title, .banner-edit-title > span')) {
      Object.assign(box.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: '100%', minHeight: '0', maxHeight: 'none'});
    }
    for (const chip of header.querySelectorAll('.chip, .banner-meta-item')) {
      Object.assign(chip.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: '100%',
        whiteSpace: 'normal', flexShrink: '1', boxSizing: 'border-box'});
    }
    for (const node of [header, ...header.querySelectorAll('*')]) {
      node.removeAttribute('role'); node.removeAttribute('tabindex'); node.removeAttribute('aria-label');
      node.style.cursor = 'default';
    }
    return header;
  }
  function stripHiddenBadges(root, selector) {
    root.querySelectorAll(selector).forEach(el => {
      const host = el.closest('[title]'), text = el.textContent;
      if (host && text && (host.title || '').includes(text)) host.removeAttribute('title');
      el.remove();
    });
  }
  // 循环圈导出：用“全部分组纵向排列”的临时列替换当前分组列，导完即还原；
  // 选择“仅淘汰赛”时暂时移除该列，快照只含淘汰赛部分。
  function applyLeagueExport(canvas, context) {
    const liveLeague = canvas.querySelector('.round-col.league-results');
    const league = context.league;
    if (!liveLeague || !league || !league.groups.length) return null;
    const parent = liveLeague.parentNode, slot = liveLeague.nextSibling;
    const knockout = canvas.querySelector('.league-knockout');
    const knockoutOnly = Boolean(knockout) && scopeSelect?.value === 'knockout';
    const games = canvas.querySelector(':scope > .league-final-games');
    const previousGamesWidth = games?.style.width;
    const liveLeagueWidth = liveLeague.offsetWidth;
    liveLeague.remove();
    let temp = null;
    const restore = () => {
      if (games) games.style.width = previousGamesWidth;
      temp?.remove();
      parent.insertBefore(liveLeague, slot);
    };
    if (!knockoutOnly) {
      temp = liveLeague.cloneNode(false);
      try {
        window.GoViewerLeague.renderExport({container: temp, data: league.data, groups: league.groups, scope: league.scope});
      } catch (error) { restore(); throw error; }
      parent.insertBefore(temp, slot);
    }
    if (games) {
      const matrixWidth = temp && Math.max(0, ...[...temp.querySelectorAll('.league-table')]
        .map(table => table.getBoundingClientRect().width));
      games.style.width = `${Math.floor(matrixWidth || liveLeagueWidth)}px`;
    }
    return {restore, knockoutOnly};
  }
  function applyGroupDoubleExport(canvas) {
    const liveGroup = canvas.querySelector('.group-double-section');
    if (!liveGroup) return null;
    const liveBridge = canvas.querySelector('.stage-bridge');
    const knockout = canvas.querySelector('.stage-knockout');
    const knockoutOnly = Boolean(knockout) && scopeSelect?.value === 'knockout';
    const wasCollapsed = liveGroup.classList.contains('is-collapsed');
    const parent = liveGroup.parentNode;
    const anchor = liveBridge ? liveBridge.nextSibling : liveGroup.nextSibling;
    const toggleBtn = liveGroup.querySelector('.group-double-toggle');
    const prevText = toggleBtn?.textContent;
    const prevExpanded = toggleBtn?.getAttribute('aria-expanded');
    if (knockoutOnly) {
      liveBridge?.remove();
      liveGroup.remove();
    } else if (wasCollapsed) {
      liveGroup.classList.remove('is-collapsed');
      if (toggleBtn) {
        toggleBtn.textContent = '收起小组赛';
        toggleBtn.setAttribute('aria-expanded', 'true');
      }
    }
    const restore = () => {
      if (knockoutOnly) {
        parent.insertBefore(liveGroup, anchor);
        if (liveBridge) parent.insertBefore(liveBridge, anchor);
      } else if (wasCollapsed) {
        liveGroup.classList.add('is-collapsed');
        if (toggleBtn) {
          toggleBtn.textContent = prevText;
          toggleBtn.setAttribute('aria-expanded', prevExpanded);
        }
      }
    };
    return {restore, knockoutOnly};
  }
  function applyTeamGridExport(canvas) {
    const teamResults = canvas.querySelector('.round-col.team-results:not(.nongshim-results)');
    if (!teamResults) return null;
    const overview = teamResults.dataset.teamView === 'overview';
    const grid = teamResults.dataset.teamView === 'round' ? teamResults.querySelector('.team-ties-grid') : null;
    const count = grid?.querySelectorAll(':scope > .team-tie').length || 0;
    if (!overview && !count) return null;
    const selected = Number(teamGridSelect?.value);
    const cols = !teamGridField?.hidden && Number.isInteger(selected) && selected >= 1 && selected <= count
      ? selected : Math.min(2, count);
    const hasLineup = Boolean(grid?.querySelector('.team-lineup'));
    const hasResult = Boolean(grid?.querySelector('.team-lineup-result-head'));
    const fontScale = Math.max(1, parseFloat(getComputedStyle(document.body).getPropertyValue('--ui-font-scale')) || 1);
    const baseCardRem = hasLineup ? (hasResult ? 34 : 28) : 18;
    const cardRem = Math.ceil(baseCardRem * fontScale);
    const minTotalRem = Math.ceil((hasLineup ? 34 : 26) * fontScale);
    const targetRem = overview ? Math.ceil(62 * fontScale) : Math.max(minTotalRem, cols * cardRem + Math.max(0, cols - 1) + 3);
    const prevWidth = teamResults.style.width;
    const prevMinWidth = teamResults.style.minWidth;
    const prevMaxWidth = teamResults.style.maxWidth;
    const prevGridCols = grid?.style.gridTemplateColumns;
    teamResults.style.width = `${targetRem}rem`;
    teamResults.style.minWidth = `${targetRem}rem`;
    teamResults.style.maxWidth = 'none';
    if (grid) grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    const restore = () => {
      teamResults.style.width = prevWidth;
      teamResults.style.minWidth = prevMinWidth;
      teamResults.style.maxWidth = prevMaxWidth;
      if (grid) grid.style.gridTemplateColumns = prevGridCols;
    };
    return {restore};
  }
  function exportViewTag(canvas, context, {isDraw, knockoutOnly}) {
    const teamBlock = canvas.querySelector('.team-results');
    if (teamBlock) {
      const teamView = teamBlock.dataset.teamView || '';
      if (teamView === 'overview') return '赛季总览';
      if (teamView === 'teams') return '队伍总览';
      if (teamView === 'schedule') return '待赛赛程';
      if (teamView === 'round') {
        const roundTitle = teamBlock.querySelector('.team-round .team-view-title')?.textContent?.trim();
        return roundTitle || '逐轮赛果';
      }
      if (teamView === 'bracket') {
        const layout = teamBlock.dataset.nongshimLayout || '';
        if (layout === 'lanes') return '擂台进程图';
        if (layout === 'table') return '逐局连胜表';
        if (layout === 'ladder') return '阶梯对阵';
        return '擂台赛对阵图';
      }
    }
    const scope = context.scope || 'main';
    if (scope === 'prelim') {
      return context.prelimGroup ? `预选赛_${context.prelimGroup}` : '预选赛';
    }
    if (scope === 'side_event') return '附赛';
    if (scope === 'unclassified') return '未归类赛段';
    if (isDraw) return '签位图';
    if (knockoutOnly) return '淘汰赛对阵图';
    if (canvas.querySelector('.group-double-section')) {
      return canvas.querySelector('.league-knockout, .round-col:not(.group-double-section)') ? '小组双败与淘汰赛' : '小组双败淘汰';
    }
    if (canvas.querySelector('.league-results')) {
      if (canvas.querySelector('.league-knockout')) return '循环赛与淘汰赛';
      const heading = canvas.querySelector('.league-header h2')?.textContent?.trim();
      return heading || '循环赛战绩';
    }
    if (canvas.querySelector('.main-list-view')) return '对局列表';
    return '对阵图';
  }

  function layoutRelayDetails(bracket, widthLimit) {
    const card = bracket.querySelector('.nongshim-detail-card');
    const table = card?.querySelector('.nongshim-detail');
    if (!table) return;
    const games = [...table.querySelectorAll('.nongshim-detail-row')];
    // Measure all fields together, including the longest names, badges and results.
    Object.assign(card.style, {width: 'max-content', minWidth: '0', maxWidth: 'none'});
    const minWidth = Math.ceil(card.getBoundingClientRect().width) + 8;
    const gap = 16;
    const capacity = Math.floor((widthLimit + gap) / (minWidth + gap));
    // Aim for at most ten games per column, keeping short lists together.
    const desired = games.length < 10 ? 1 : Math.max(2, Math.ceil(games.length / 10));
    const count = Math.min(desired, capacity);
    if (count < 2) {
      card.style.width = 'fit-content';
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'nongshim-export-detail-grid';
    Object.assign(grid.style, {display: 'grid', gridTemplateColumns: `repeat(${count}, minmax(${minWidth}px, 1fr))`,
      gap: gap + 'px', alignItems: 'start'});
    let stage, body, index = 0;
    for (const row of [...table.tBodies[0].rows]) {
      if (row.classList.contains('nongshim-detail-stage')) {
        stage = row;
        continue;
      }
      if (index === Math.ceil(grid.childElementCount * games.length / count)) {
        const column = card.cloneNode(false);
        column.style.width = '100%';
        const t = table.cloneNode(false);
        t.append(table.tHead.cloneNode(true));
        body = t.createTBody();
        column.append(t);
        grid.append(column);
      }
      if (stage && (!body.rows.length || row.previousElementSibling === stage)) {
        const label = stage.cloneNode(true);
        if (row.previousElementSibling !== stage) label.querySelector('strong')?.append('（续）');
        body.append(label);
      }
      body.append(row.cloneNode(true));
      index++;
    }
    card.replaceWith(grid);
  }

  function layoutRelayRosters(bracket) {
    const lists = [...bracket.querySelectorAll('.nongshim-roster-pips:not(.is-single-row)')];
    const sizes = lists.map(list => {
      const widest = Math.max(1, ...[...list.children].map(pip => pip.getBoundingClientRect().width));
      const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
      const capacity = Math.max(1, Math.floor((list.clientWidth + gap) / (widest + gap)));
      const n = list.childElementCount;
      return Math.ceil(n / Math.ceil(n / capacity));
    });
    lists.forEach((list, i) => {
      if (sizes[i] && sizes[i] < list.childElementCount) {
        Object.assign(list.style, {display: 'grid', gridTemplateColumns: `repeat(${sizes[i]}, minmax(0, 1fr))`});
      } else list.style.flexWrap = 'nowrap';
    });
  }

  function applyNongshimLanesExport(canvas, hideDetail, data) {
    const source = canvas.querySelector('.nongshim-bracket[data-nongshim-layout="lanes"]');
    if (!source) return null;
    const bracket = source.cloneNode(true);
    const restore = () => bracket.replaceWith(source);
    source.replaceWith(bracket);
    try {
      const lane = bracket.querySelector('.nongshim-lanes');
      const unit = parseFloat(getComputedStyle(bracket).fontSize);
      // Use the actual grid track widths at export scale, independent of the viewport.
      const laneLimit = 132 * unit;
      const detailLimit = 180 * unit;
      const label = lane.querySelector('.nongshim-lane-name')?.getBoundingClientRect().width || 0;
      const span = lane.getBoundingClientRect().width - label;
      const count = Math.ceil(span / Math.max(unit, laneLimit - label));
      if (count > 1) {
        const team = window.GoViewerTeam;
        const rows = team.laneRows(team.nongshimModel(data), count);
        lane.closest('.nongshim-lanes-card').outerHTML = rows.map(model =>
          team.renderLaneCard({model, flag: window.GoViewerFlags.html})).join('');
      }
      if (hideDetail) bracket.querySelector('.nongshim-detail-section')?.remove();
      else layoutRelayDetails(bracket, detailLimit);
      layoutRelayRosters(bracket);
      return {restore};
    } catch (error) {
      restore();
      throw error;
    }
  }

  // Inline styles, removed controls and font fallback can change the clone's
  // height. Measure it outside the viewer's CSS, as it appears in foreignObject.
  function fitRelaySnapshot(wrapper, crop, padding) {
    const host = document.createElement('div');
    Object.assign(host.style, {all: 'initial', position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden'});
    host.attachShadow({mode: 'closed'}).append(wrapper);
    document.body.append(host);
    try {
      const top = crop.getBoundingClientRect().top;
      const content = crop.querySelectorAll('.nongshim-bracket, .nongshim-lanes, .nongshim-detail, .nongshim-team-card');
      const bottom = Math.max(...Array.from(content, el => el.getBoundingClientRect().bottom));
      crop.style.height = Math.ceil(bottom - top + padding) + 'px';
      wrapper.style.height = 'auto';
      const height = Math.ceil(wrapper.getBoundingClientRect().height);
      wrapper.style.height = height + 'px';
      return height;
    } finally {
      host.remove();
    }
  }

  async function snapshot() {
    let context = window.getBracketExportContext();
    const canvas = document.getElementById('canvas');
    if (!context || (!canvas.querySelector('.round-col') && !canvas.querySelector('.draw-board'))) throw new Error('尚未加载对阵图，请稍后重试。');
    await document.fonts.ready;
    const isDraw = context.mode === 'draw';
    const originalOrient = context.orientation;
    const screenZoom = canvas.style.zoom;
    const viewport = canvas.parentElement;
    const scroller = getComputedStyle(viewport).overflowY === 'visible'
      ? viewport.closest('.app-container') || viewport : viewport;
    const scrollLeft = scroller.scrollLeft, scrollTop = scroller.scrollTop;
    const hideRoundNumber = !showRoundNumber?.checked;
    const hideMatchNumber = !showMatchNumber?.checked;
    const displaySeriesDates = seriesDatesEnabled();
    const hideNongshimDetail = Boolean(canvas.querySelector('.nongshim-bracket[data-nongshim-layout="lanes"]'))
      && Boolean(showNongshimDetail && !showNongshimDetail.checked);
    const forceLight = Boolean(window.GoViewerPrefs?.get?.()?.exportLight);
    document.body.classList.add('export-capture');
    if (forceLight) document.body.classList.add('export-force-light');
    if (hideRoundNumber) document.body.classList.add('export-hide-round-number');
    if (hideMatchNumber) document.body.classList.add('export-hide-match-number');
    if (displaySeriesDates) document.body.classList.add('export-show-series-dates');
    if (hideNongshimDetail) document.body.classList.add('export-hide-nongshim-detail');
    let leagueExport = null;
    let groupDoubleExport = null;
    let teamGridExport = null;
    let nongshimLanesExport = null;
    let switchedOrient = false;
    try {
      const targetOrient = exportOrientation?.value;
      const orientGroup = document.getElementById('orientationToggleGroup');
      if (!isDraw && orientGroup && !orientGroup.hidden
        && (targetOrient === 'horizontal' || targetOrient === 'vertical')
        && targetOrient !== originalOrient && window.GoViewerBracketOrientation?.setTemporary) {
        window.GoViewerBracketOrientation.setTemporary(targetOrient);
        switchedOrient = true;
        context = window.getBracketExportContext();
      }
      // Measure and style-sample the bracket at 1x scale so CSS zoom never skews borders or text widths.
      canvas.style.zoom = '1';
      leagueExport = applyLeagueExport(canvas, context);
      groupDoubleExport = applyGroupDoubleExport(canvas);
      teamGridExport = applyTeamGridExport(canvas);
      nongshimLanesExport = applyNongshimLanesExport(canvas, hideNongshimDetail, context.data);
      await frame(); window.prepareBracketExport();
      if (useFlagImages) await embedVisibleFlags();
      await window.GoViewerFlags?.loadHistories?.();
      const notes = showAffiliationNotes?.checked ? await affiliationNotes(context.data, canvas) : [];
      const canvasWidth = Math.ceil(Math.max(canvas.scrollWidth, canvas.offsetWidth));
      const canvasHeight = Math.ceil(Math.max(canvas.scrollHeight, canvas.offsetHeight));
      const origin = canvas.getBoundingClientRect(), zoom = 1;
      // Layout containers can be as tall as the viewport; crop to painted bracket content.
      const boxes = [...canvas.querySelectorAll('.round-header, .wiki-round-pill, .wiki-date-label, .match-card, .wiki-match-table, .wiki-r1-block-table, .wiki-third-title, .finals-container, .finals-champion, .wiki-finals-champion, .third-place-container, .series-node, .draw-date-group, .draw-final-plaque, .draw-champion-box, .draw-final-matchup, .draw-third-unit, .team-results, .team-results .team-tie, .team-results .team-board-table, .nongshim-bracket, .nongshim-summary, .nongshim-teams-strip, .nongshim-lanes, .nongshim-detail, .nongshim-stage, .nongshim-ladder-table, .nongshim-streak-table, .league-results, .league-table, .league-final-games .series-game-row, .group-double-section, .stage-bridge, .gsl-card, .double-lane-divider, .ryusei-ladder-groups')]
        .filter(el => getComputedStyle(el).display !== 'none')
        .map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
      const overview = canvas.querySelector('.prelim-overview, .prelim-summary-grid');
      if (overview) boxes.push(overview.getBoundingClientRect());
      const left = Math.floor(Math.min(...boxes.map(r => (r.left - origin.left) / zoom)));
      const top = Math.floor(Math.min(...boxes.map(r => (r.top - origin.top) / zoom)));
      const right = Math.ceil(Math.max(...boxes.map(r => (r.right - origin.left) / zoom)));
      const bottom = Math.ceil(Math.max(...boxes.map(r => (r.bottom - origin.top) / zoom)));
      const padding = 24, width = right - left + padding * 2, height = bottom - top + padding * 2;
      const copy = canvas.cloneNode(true); copyStyled(canvas, copy);
      if (isDraw) {
        // Let text use its full intrinsic size when the SVG image uses fallback fonts.
        for (const name of copy.querySelectorAll('.draw-slip-name')) {
          name.style.height = 'auto';
          if (!name.classList.contains('is-horizontal-name')) name.style.width = 'auto';
        }
        copy.querySelectorAll('.draw-unit-actions').forEach(el => el.remove());
      }
      if (teamGridExport && canvas.querySelector('.team-results[data-team-view="round"]')) {
        // The open lineup table already carries both team names. Keep scored and collapsed headers intact.
        copy.querySelectorAll('.team-tie').forEach(tie => {
          if (tie.querySelector('.team-lineup thead')) {
            tie.querySelectorAll('.team-lineup-no-score').forEach(el => el.remove());
          }
        });
      }
      // 已在导出布局中隐藏，克隆后移除可避免编号或标签文字进入 SVG 文本层；同时去掉含编号的悬停标题。
      if (hideRoundNumber) stripHiddenBadges(copy, '.numbering-badge.numbering-round');
      if (hideMatchNumber) stripHiddenBadges(copy, '.numbering-badge:not(.numbering-round)');
      copy.querySelectorAll('.series-footer .series-unrecorded').forEach(el => el.closest('.series-footer').remove());
      if (!displaySeriesDates) copy.querySelectorAll('.series-outcome-date').forEach(el => el.remove());
      if (document.body.dataset.finalsBadges === 'off') {
        copy.querySelectorAll('.finals-award-badge, .wiki-finals-champion').forEach(el => el.remove());
      }
      if (hideNongshimDetail) copy.querySelectorAll('.nongshim-detail-section').forEach(el => el.remove());
      copy.querySelectorAll('.nongshim-sgf-tag, .nongshim-sec-sub.is-interactive, .nongshim-meta-status.is-ongoing, .nongshim-detail .nongshim-detail-kifu-col').forEach(el => el.remove());
      copy.querySelectorAll('.nongshim-detail').forEach(table => {
        const colCount = table.querySelectorAll('thead th').length;
        if (colCount > 0) {
          table.querySelectorAll('.nongshim-detail-stage td[colspan]').forEach(td => td.setAttribute('colspan', String(colCount)));
        }
      });
      Object.assign(copy.style, {width: canvasWidth + 'px', height: canvasHeight + 'px', minWidth: '0', minHeight: '0',
        margin: '0', zoom: '1', transform: 'none', position: 'absolute', left: padding - left + 'px', top: padding - top + 'px', overflow: 'visible'});
      const connectors = copy.querySelector('.svg-connectors');
      if (connectors) { connectors.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); connectors.setAttribute('viewBox', `0 0 ${canvasWidth} ${canvasHeight}`); }
      copy.querySelectorAll('.gsl-card-svg').forEach(el => el.setAttribute('xmlns', 'http://www.w3.org/2000/svg'));
      const isWiki = context.mode === 'wiki';
      const knockoutOnly = Boolean(leagueExport?.knockoutOnly || groupDoubleExport?.knockoutOnly);
      const viewTag = exportViewTag(canvas, context, {isDraw, knockoutOnly});
      const modeTag = isDraw ? '抽签展板式' : (isWiki ? '维基版' : '现代版') + (context.orientation === 'vertical' ? '_竖版' : '');
      const palette = getComputedStyle(document.body);
      const background = palette.getPropertyValue('--canvas-bg').trim() || (isWiki || isDraw ? '#ffffff' : '#17191f');
      const text = palette.getPropertyValue('--text-main').trim() || (isWiki || isDraw ? '#202122' : '#eff0f5');
      const fallbackFont = '"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
      const font = palette.getPropertyValue('--font-ui').trim() || palette.fontFamily || fallbackFont;
      const bannerTitle = document.querySelector('.banner h2');
      const bannerTitleStyle = bannerTitle ? getComputedStyle(bannerTitle) : null;
      const rawDisplayFont = (bannerTitleStyle && bannerTitleStyle.fontFamily)
        || palette.getPropertyValue('--font-display').trim()
        || font;
      const titleFont = /^var\(/i.test(rawDisplayFont) ? font : rawDisplayFont;
      const titleWeight = (bannerTitleStyle && bannerTitleStyle.fontWeight) || '600';
      const fontScale = Math.max(0.75, Math.min(2, parseFloat(palette.getPropertyValue('--ui-font-scale')) || 1));
      const bodySize = `${Math.round(13 * fontScale * 10) / 10}px`;
      const titleSize = `${Math.round(22 * fontScale * 10) / 10}px`;
      const headerBg = palette.getPropertyValue('--bg-secondary').trim() || background;
      const borderSubtle = palette.getPropertyValue('--border-color').trim()
        || palette.getPropertyValue('--border-subtle').trim()
        || 'rgba(128,128,128,0.22)';
      const textSecondary = palette.getPropertyValue('--text-secondary').trim() || text;
      const textMuted = palette.getPropertyValue('--text-muted').trim() || textSecondary;
      const badgeBg = palette.getPropertyValue('--bg-tertiary').trim() || background;
      const webHeader = headerStyle.value === 'web';
      const header = webHeader ? webpageHeader(width) : document.createElement('div');
      if (!webHeader) {
        header.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
        Object.assign(header.style, {width: width + 'px', padding: '22px 24px 16px', boxSizing: 'border-box',
          background: headerBg, borderBottom: `1px solid ${borderSubtle}`,
          color: text, fontFamily: font, fontSize: bodySize, lineHeight: '1.6'});
        if (isDraw) header.style.textAlign = 'center';
        const resultParts = [
          ['冠军', context.champion],
          ['亚军', context.runner],
          [context.scoreLabel || '决赛总比分', context.score],
        ]
          .filter(([, value]) => value && value !== '待定' && (!isDraw || value !== '—'))
          .map(([label, value]) => `${escape(label)}：${escape(value)}`);
        const statusBadge = context.statusText
          ? `<span style="display:inline-block;padding:1px 8px;border-radius:3px;background:${badgeBg};border:1px solid ${borderSubtle};color:${textSecondary};font-size:0.9em;line-height:1.45;vertical-align:baseline;margin-right:8px">${escape(context.statusText)}</span>`
          : '';
        const periodAndRules = [context.period, context.rules].filter(Boolean).map(escape).join(' · ');
        const compactTeamRound = Boolean(teamGridExport && canvas.querySelector('.team-results[data-team-view="round"]'));
        const teamPeriod = context.period ? escape(context.period) : '';
        const teamResults = resultParts.join('　');
        const teamMeta = [teamPeriod, teamResults].filter(Boolean).join(' · ');
        const metaLines = compactTeamRound
          ? `${(statusBadge || teamMeta) ? `<p style="margin:0;color:${textSecondary}">${statusBadge}${teamMeta}</p>` : ''}${context.rules ? `<p class="team-export-rules" style="margin:5px 0 0;color:${textMuted};text-wrap:pretty">${escape(context.rules)}</p>` : ''}`
          : resultParts.length > 0
          ? `<p style="margin:0;color:${textSecondary};font-weight:500">${statusBadge}${resultParts.join('　')}</p>${periodAndRules ? `<p style="margin:5px 0 0;color:${textMuted}">${periodAndRules}</p>` : ''}`
          : (statusBadge || periodAndRules)
            ? `<p style="margin:0;color:${textMuted}">${statusBadge}${periodAndRules}</p>`
            : '';
        header.innerHTML = `<h1 style="font-size:${titleSize};line-height:1.35;letter-spacing:-0.01em;margin:0 0 8px;color:${text}">${escape(context.title)}</h1>
        ${metaLines}`;
        const h1 = header.querySelector('h1');
        if (h1 && context.unofficialEdition) {
          const badge = document.createElement('span');
          badge.textContent = '非正式';
          badge.className = 'unofficial-badge edition-unofficial-badge';
          Object.assign(badge.style, {display: 'inline-block', marginInlineStart: '0.6em', padding: '0.1em 0.45em', borderRadius: '4px', background: badgeBg, color: textSecondary, fontSize: '0.55em', fontWeight: '500', verticalAlign: 'middle', whiteSpace: 'nowrap'});
          h1.append(badge);
        }
        if (h1) {
          Object.assign(h1.style, {
            fontFamily: titleFont,
            fontWeight: titleWeight,
            fontSize: titleSize,
          });
        }
      }
      const prelimLabel = context.scope === 'prelim' ? ['预选赛', context.prelimGroup].filter(Boolean).join(' · ') : '';
      if (prelimLabel || (webHeader && context.projectLabel)) {
        const heading = header.querySelector(webHeader ? 'h2' : 'h1');
        appendPrelimLabel(heading, prelimLabel || context.projectLabel);
      }
      Object.assign(header.style, {position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden'});
      document.body.appendChild(header); const headerHeight = Math.ceil(header.getBoundingClientRect().height); header.remove();
      Object.assign(header.style, {position: 'static', left: 'auto', top: 'auto', visibility: 'visible'});
      const footer = document.createElement('div');
      footer.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      Object.assign(footer.style, {width: width + 'px', boxSizing: 'border-box', padding: '0',
        color: text, background, fontFamily: font, fontSize: bodySize, lineHeight: '1.6', overflowWrap: 'anywhere'});
      if (notes.length) {
        const noteWrap = document.createElement('div');
        Object.assign(noteWrap.style, {padding: '0 24px 12px', boxSizing: 'border-box'});
        for (const note of notes) {
          const line = document.createElement('div');
          line.textContent = note;
          noteWrap.appendChild(line);
        }
        footer.appendChild(noteWrap);
      }
      const watermark = window.GoViewerExportWatermark?.createHtmlFooter?.({
        width,
        fontScale,
        paddingX: 24,
        marginTop: 0,
        hasUpperNote: notes.length > 0,
        color: textSecondary,
        borderColor: borderSubtle,
        fontFamily: titleFont,
      });
      if (watermark) footer.appendChild(watermark);
      Object.assign(footer.style, {position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden'});
      document.body.appendChild(footer); const footerHeight = Math.ceil(footer.getBoundingClientRect().height); footer.remove();
      Object.assign(footer.style, {position: 'static', left: 'auto', top: 'auto', visibility: 'visible'});
      let totalHeight = headerHeight + height + footerHeight;
      const wrapper = document.createElement('div'); wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      Object.assign(wrapper.style, {width: width + 'px', height: totalHeight + 'px', background, color: text, fontFamily: font, margin: '0', padding: '0', overflow: 'hidden'});
      const crop = document.createElement('div');
      Object.assign(crop.style, {width: width + 'px', height: height + 'px', position: 'relative', overflow: 'hidden'});
      crop.append(copy); wrapper.append(header, crop, footer);
      if (nongshimLanesExport) totalHeight = fitRelaySnapshot(wrapper, crop, padding);
      const serialized = new XMLSerializer().serializeToString(wrapper);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalHeight}" viewBox="0 0 ${width} ${totalHeight}">
        <title>${escape([context.title, prelimLabel].filter(Boolean).join(' '))}</title><rect width="100%" height="100%" fill="${background}"/>
        <foreignObject x="0" y="0" width="${width}" height="${totalHeight}">${serialized}</foreignObject></svg>`;
      const filename = [
        context.year,
        context.shortName,
        context.editionNumber != null ? `第${context.editionNumber}届` : '',
        viewTag,
        modeTag,
        webHeader ? '网页版标题' : '',
      ].filter(Boolean).join('_').replace(/[<>:"/\\|?*\x00-\x1f\s]+/g, '_');
      return {svg, width, height: totalHeight, filename, fontFamilies: [font, titleFont, palette.getPropertyValue('--font-mono').trim()]};
    } finally {
      nongshimLanesExport?.restore?.();
      teamGridExport?.restore?.();
      groupDoubleExport?.restore?.();
      leagueExport?.restore?.();
      document.body.classList.remove('export-capture', 'export-force-light', 'export-hide-round-number', 'export-hide-match-number', 'export-show-series-dates', 'export-hide-nongshim-detail');
      if (switchedOrient && window.GoViewerBracketOrientation?.setTemporary) {
        window.GoViewerBracketOrientation.setTemporary(originalOrient);
      }
      canvas.style.zoom = screenZoom;
      scroller.scrollLeft = scrollLeft;
      scroller.scrollTop = scrollTop;
      window.prepareBracketExport();
    }
  }
  function pngSize(snap) {
    const requested = Math.max(1, Math.min(3, Number(exportScale?.value) || 2));
    const maxPixels = requested >= 3 ? 40000000 : 24000000;
    const scale = Math.min(requested, 16384 / Math.max(snap.width, snap.height), Math.sqrt(maxPixels / (snap.width * snap.height)));
    return {scale, width:Math.ceil(snap.width * scale), height:Math.ceil(snap.height * scale)};
  }
  async function rasterize(snap) {
    const fontCss = await embeddedFontCss(snap.fontFamilies || []);
    const svgForRaster = fontCss ? snap.svg.replace('</title>', `</title><defs><style>${fontCss}</style></defs>`) : snap.svg;
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgForRaster);
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('图片生成失败，请改用 SVG 导出。')); });
    const {scale,width,height} = pngSize(snap);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('浏览器无法生成 PNG，请使用 SVG 导出。');
    ctx.scale(scale, scale); ctx.drawImage(image, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 生成失败，请使用 SVG 导出。')), 'image/png'));
  }
  function download(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  // Standalone WebUI has the original SVGs and no offline flag bundle.
  const useFlagImages = Boolean(document.querySelector('meta[name="go-stats-export-flags"][content="svg"]'));
  async function embedVisibleFlags() {
    const flags = window.GO_EXPORT_FLAGS ||= {};
    const images = document.querySelectorAll('#canvas img, .banner img');
    const paths = new Set([...images].map(img => img.getAttribute('src')));
    await Promise.all([...paths].map(async src => {
      if (!/^assets\/flags\/[A-Z]{2,3}\.svg$/.test(src) || flags[src]) return;
      const response = await fetch(src);
      if (!response.ok) throw new Error('旗帜导出资料缺失，请刷新页面后重试。');
      flags[src] = await blobToDataUrl(new Blob([await response.arrayBuffer()], {type: 'image/svg+xml'}));
    }));
  }
  let exportFlagsTask = null;
  function loadExportFlags() {
    if (useFlagImages || window.GO_EXPORT_FLAGS) return Promise.resolve();
    if (!exportFlagsTask) {
      exportFlagsTask = new Promise(resolve => {
        const script = document.createElement('script');
        script.src = 'data/export_flags.js';
        script.onload = resolve;
        script.onerror = () => { exportFlagsTask = null; resolve(); };
        document.head.append(script);
      });
    }
    return exportFlagsTask;
  }
  const frames = window.GoViewerExportFrames;
  const field = id => document.getElementById('export'+id);
  const frameSelect = field('Frame'), preview = field('Preview'), viewport = field('Viewport');
  const allPages = field('All'), zoom = field('Zoom');
  const frameKey = 'go_bracket_export_frame_v1';
  let revision = 0, pageIndex = 0, previewTimer, previewUrl, sheetTask, rendering = Promise.resolve();
  let currentPages = [], cachedImage, preferred = 'original';
  const perFrameScale = {original:exportScale.value};
  try {
    preferred = localStorage.getItem(frameKey) || 'original';
    const savedRanks = localStorage.getItem(frameKey+'_ranks');
    field('FrameRanks').checked = savedRanks === null
      ? document.documentElement.hasAttribute('data-rank-events') : savedRanks === '1';
    for (const key of Object.keys(frames.formats)) {
      const val = localStorage.getItem(SCALE_KEY+'_'+key);
      if (['1','2','3'].includes(val)) perFrameScale[key] = val;
    }
  } catch (_) {}
  const canShow = () => dialog.open && document.body.dataset.spoiler !== 'hidden';
  const selectedFrame = () => frames.formats[frameSelect.value];
  function updateFrameHint() {
    const mobile = ['portrait','landscape'].includes(frameSelect.value);
    field('PaginateField').hidden = !mobile;
    const suggested = window.matchMedia('(max-width: 600px) and (orientation: portrait)').matches
      ? '手机竖屏' : window.matchMedia('(max-height: 520px) and (orientation: landscape)').matches ? '手机横屏' : '电脑宽屏';
    field('FrameHint').textContent = !selectedFrame() ? '保留原有布局。当前屏幕推荐「'+suggested+'」。'
      : mobile && !field('Paginate').checked ? '整张签表从左到右，保留完整晋级连线。'
      : '从左到右晋级，按签表大小自动分图。';
  }
  function configureFrame() {
    const profile = selectedFrame();
    field('FrameDetails').hidden = !profile;
    updateFrameHint();
    orientationField.hidden = Boolean(profile) || Boolean(document.querySelector('#canvas .team-results'))
      || document.getElementById('orientationToggleGroup')?.hidden !== false;
    const oldScale = perFrameScale[frameSelect.value];
    exportScale.value = oldScale || String(profile?.scale || 2);
    updateScaleHint();
    const webOption = headerStyle.querySelector('option[value="web"]');
    webOption.textContent = profile ? '附赛事资料页' : '网页版标题';
    updateHeaderStyle();
  }
  function resetImage() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.hidden = true;
    preview.removeAttribute('src');
    delete preview.dataset.frame;
    field('Dimensions').textContent = '';
    field('PreviewState').hidden = false;
    field('PreviewState').textContent = '正在生成预览…';
    zoom.disabled = true;
    cachedImage = null;
  }
  function resetZoom() {
    viewport.classList.remove('is-zoomed');
    zoom.setAttribute('aria-pressed','false');
    zoom.textContent = '查看原大';
    viewport.scrollTo(0,0);
  }
  function invalidate() {
    ++revision;
    clearTimeout(previewTimer);
    resetImage();
    resetZoom();
    sheetTask = null;
    currentPages = [];
    pageIndex = 0;
    field('AllField').hidden = field('Pages').hidden = true;
    field('Page').textContent = '';
  }
  async function sheets() {
    const id = revision;
    if (!sheetTask) {
      // Original exports briefly switch the live layout. Serialize those
      // captures even when a user changes settings or closes the dialog.
      sheetTask = rendering.then(async () => {
        if (!canShow() || id !== revision) return [];
        const numbered = showRoundNumber?.checked || showMatchNumber?.checked;
        await Promise.all([document.fonts.ready,loadExportFlags(),numbered ? window.GoNumbering?.ensureLoaded() : null]);
        if (!canShow() || id !== revision) return [];
        if (numbered) window.GoNumbering?.decorate(document);
        if (!selectedFrame()) return [await snapshot()];
        const context = window.getBracketExportContext();
        const canvas = document.getElementById('canvas');
        await window.GoViewerFlags?.loadHistories?.();
        if (useFlagImages) await embedVisibleFlags();
        const notes = showAffiliationNotes?.checked ? await affiliationNotes(context.data,canvas) : [];
        if (!canShow() || id !== revision) return [];
        const light = window.GoViewerPrefs?.get?.()?.exportLight;
        if (light) document.body.classList.add('export-force-light');
        try {
          return frames.render(context,frameSelect.value,{
            paginate:field('Paginate').checked,
            notes, web:headerStyle.value === 'web',omitNote:omitNote?.checked,
            ranks:field('FrameRanks').checked, gameDates:field('FrameDates').checked,
            roundNumber:showRoundNumber?.checked, matchNumber:showMatchNumber?.checked,
            seriesDates:seriesDatesEnabled()
          });
        } finally {
          if (light) document.body.classList.remove('export-force-light');
        }
      });
      rendering = sheetTask.catch(()=>{});
    }
    const pages = await sheetTask;
    if (!canShow() || id !== revision) return [];
    currentPages = pages;
    return pages;
  }
  function pngFor(snap) {
    if (cachedImage?.snap !== snap) cachedImage = {snap,blob:rasterize(snap)};
    return cachedImage.blob;
  }
  async function showPreview() {
    const id = revision, index = pageIndex;
    const valid = () => canShow() && id === revision && index === pageIndex;
    try {
      const pages = await sheets();
      if (!valid() || !pages.length) return;
      const snap = pages[index], {width,height} = pngSize(snap);
      field('Dimensions').textContent = `PNG  ${width} × ${height}`;
      field('AllField').hidden = field('Pages').hidden = pages.length < 2;
      field('Page').textContent = snap.label || '';
      field('Prev').disabled = !index;
      field('Next').disabled = index === pages.length-1;
      const blob = await pngFor(snap);
      if (!valid()) return;
      previewUrl = URL.createObjectURL(blob);
      preview.src = previewUrl;
      await preview.decode();
      if (!valid()) return;
      preview.dataset.frame = frameSelect.value;
      preview.hidden = false;
      field('PreviewState').hidden = true;
      zoom.disabled = false;
    } catch (error) {
      if (!valid()) return;
      field('PreviewState').textContent = publicMode ? '预览失败，请重试。' : error.message;
      sheetTask = cachedImage = null;
    }
  }
  function schedule() {
    invalidate();
    if (canShow()) previewTimer = setTimeout(showPreview,180);
  }
  function changePage(delta) {
    if (busy || !currentPages[pageIndex+delta]) return;
    pageIndex += delta;
    resetZoom();
    resetImage();
    showPreview();
  }
  field('Prev').onclick = () => changePage(-1);
  field('Next').onclick = () => changePage(1);
  zoom.onclick = () => {
    if (viewport.classList.contains('is-zoomed')) return resetZoom();
    viewport.classList.add('is-zoomed');
    zoom.setAttribute('aria-pressed','true');
    zoom.textContent = '适合屏幕';
  };
  frameSelect.addEventListener('change',()=>{
    preferred = frameSelect.value;
    try { localStorage.setItem(frameKey,preferred); } catch (_) {}
    configureFrame();
  });
  dialog.addEventListener('change',e=>{
    if (e.target === allPages) return;
    if (e.target === field('Paginate')) updateFrameHint();
    if (e.target === field('FrameRanks')) {
      try { localStorage.setItem(frameKey+'_ranks',e.target.checked?'1':'0'); } catch (_) {}
    }
    status.textContent = dialog.dataset.roundLabel || '';
    schedule();
  });
  dialog.addEventListener('close',invalidate);
  new MutationObserver(()=>{
    if (dialog.open && !canShow()) dialog.close();
  }).observe(document.body,{attributes:true,attributeFilter:['data-spoiler']});
  async function exportImage(type) {
    if (!canShow() || busy) return;
    busy = true;
    const controls = [...dialog.querySelectorAll('select,input,#btnExportPng,#btnExportSvg')].filter(el=>!el.disabled);
    controls.forEach(el=>{ el.disabled=true; });
    const id = revision;
    status.textContent = '正在生成' + dialog.dataset.viewName + '…';
    try {
      const pages = await sheets();
      if (!pages.length || !canShow()) return;
      const files = [], selected = allPages.checked ? pages : [pages[pageIndex]];
      for (const snap of selected) {
        if (id !== revision || !canShow()) return;
        if (selected.length > 1) status.textContent = `正在生成 ${files.length+1} / ${selected.length}`;
        let blob;
        if (type === 'png') blob = snap === pages[pageIndex] ? await pngFor(snap) : await rasterize(snap);
        else {
          const titleCss = await embeddedFontCss([snap.fontFamilies?.[1]]);
          const svg = titleCss ? snap.svg.replace('</title>', `</title><defs><style>${titleCss}</style></defs>`) : snap.svg;
          blob = new Blob([svg], {type:'image/svg+xml;charset=utf-8'});
        }
        files.push({blob,name:snap.filename+'.'+type});
      }
      const zip = files.length > 1;
      const data = zip ? await frames.archive(files) : files[0].blob;
      if (id !== revision || !canShow()) return;
      download(data,zip ? pages[0].filename.replace(/_\d+$/,'')+'_'+type+'.zip' : files[0].name);
      status.textContent = zip ? `已打包 ${files.length} 张 ${type.toUpperCase()}。` : `已生成 ${type.toUpperCase()}。`;
    } catch (error) {
      sheetTask = cachedImage = null;
      status.textContent = publicMode ? '导出失败，请稍后重试。' : error.message;
    } finally {
      busy = false;
      controls.forEach(el=>{ el.disabled=false; });
      updateHeaderStyle();
    }
  }
  window.GoViewerOpenExport = () => {
    const exportBtn = document.getElementById('btnExportBracket');
    const canvas = document.getElementById('canvas');
    if (document.body.dataset.spoiler === 'hidden' || exportBtn?.hidden ||
      (canvas?.dataset.mainList === 'true' && !canvas.querySelector('.round-col, .draw-board'))) return;
    window.GoViewerTable?.hide();
    const kinds = exportUiKinds();
    const viewName = exportBtn.dataset.viewName || '对阵图';
    dialog.dataset.viewName = viewName;
    field('DialogTitle').textContent = '导出' + viewName;
    preview.alt = viewName + '预览';
    const team = canvas.querySelector('.team-results');
    const round = team?.querySelector('.team-standing h3, .team-round .team-view-title')?.textContent.trim();
    dialog.dataset.roundLabel = round || '';
    const caption = [viewName, round].filter(Boolean).join(' · ');
    preview.closest('.bracket-preview').setAttribute('aria-label', caption + '预览');
    syncScopeOptions(kinds);
    const tree = window.getBracketExportContext()?.exportTree;
    const available = tree?.rounds.some(r => r.matches.length) && !kinds.isGroupDouble && !kinds.isLeague &&
      !canvas.querySelector('.team-results,.nongshim-bracket,.prelim-overview,.ryusei-ladder-groups');
    field('FrameField').hidden = field('FrameHint').hidden = !available;
    frameSelect.value = available && Object.hasOwn(frames.formats,preferred) ? preferred : 'original';
    field('FrameDates').checked = canvas.classList.contains('show-game-dates');
    field('Paginate').checked = false;
    allPages.checked = true;
    configureFrame();
    status.textContent = kinds.isLeague
      ? (kinds.hasKnockout ? '导出全部循环圈分组与淘汰赛。' : '导出全部循环圈分组。')
      : kinds.isGroupDouble
      ? (kinds.hasKnockout ? '导出小组双败与淘汰赛。' : '导出小组双败阶段。')
      : dialog.dataset.roundLabel;
    dialog.showModal();
    dialog.querySelector('.export-options').scrollTop = 0;
    schedule();
  };
  pngButton.onclick = () => exportImage('png'); svgButton.onclick = () => exportImage('svg');
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  document.getElementById('closeExportDialog').onclick = () => { if (!busy) dialog.close(); };
})();
