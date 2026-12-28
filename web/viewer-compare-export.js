/* Multi-player reports share the site's computed-style export utility. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const pct = value => value == null ? '—' : (value * 100).toFixed(1) + '%';
  const nation = code => code && code !== 'OTHER' ? window.GoViewerFlags.info(code).name : '其他／未知';
  const period = q => q.year ? q.year + '年' : q.from || q.to
    ? (q.from || '不限') + ' 至 ' + (q.to || '不限') : '全部年份';

  const spoilersHidden = () => document.body.dataset.spoiler === 'hidden';

  function download(blob, filename) {
    if (spoilersHidden()) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  function csvCell(value) {
    let text = String(value ?? '');
    if (typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function exportCsv(report) {
    const {data, groups, tiers, footnote} = report;
    const rows = [['模块', '对象', '项目', '对象 ID', '项目 ID', '对局', '胜', '负', '无胜负',
      '其他完成结果', '胜率', '占比', '指标值', '说明']];
    const push = (module, obj, item, bucket = {}, options = {}) => {
      rows.push([module, obj, item, options.id, options.itemId, bucket.total,
        bucket.wins, bucket.losses, bucket.no_result, bucket.other_results,
        bucket.win_rate, bucket.share, options.value, options.note]);
    };
    const keys = {world_all: '世界大赛全部赛段', world: '世界大赛本赛',
      women_world: '女子世界大赛', international: '其他国际赛', domestic: '国内赛'};
    const color = {black: '执黑', white: '执白', unknown: '黑白未知'};
    for (const player of data.players) {
      const name = player.name_zh;
      const id = player.id;
      const o = player.overall;
      const s = player.opponent_strength;
      const meta = {id};
      push('总览', name, '全部对局', o, {...meta, note: nation(player.nationality)});
      const metrics = {'排除前胜率': o.baseline_win_rate, '胜率变化（百分点）': o.win_rate_delta_pp,
        '排除前名次': o.baseline_rank, '当前名次': o.rank, '名次变化': o.rank_delta,
        '最长连胜': o.max_win_streak, '最长连败': o.max_loss_streak,
        '白黑胜率差（百分点）': player.by_color.white_minus_black_pp, '出生年份': player.birth_year};
      for (const [label, value] of Object.entries(metrics)) {
        push('总览', name, label, {}, {...meta, value});
      }
      push('等级分', name, '对手均分', {total: s.matched_games},
        {...meta, value: s.avg_rating, note: '匹配 ' + s.matched_games + '/' + s.total_games + ' 局'});
      push('等级分', name, '对前 20', s.vs_top20, meta);
      push('等级分', name, '对前 50', s.vs_top50, meta);
      for (const [key, label] of Object.entries(tiers)) push('赛事分类', name, label, player.by_tier[key], meta);
      for (const [key, label] of Object.entries(keys)) push('赛事类别', name, label, player.by_category[key], meta);
      for (const [key, label] of Object.entries(color)) push('黑白', name, label, player.by_color[key], meta);
      const regions = window.GoViewerFlags.opponentRegions(player.by_country, player.by_association_country);
      for (const [key, bucket] of Object.entries(regions || {})) push('对手地区', name, nation(key), bucket, meta);
      if (player.main_arena) push('主战场', name, nation(player.main_arena.code), {total: player.main_arena.games},
        {...meta, note: '共 ' + player.main_arena.total + ' 局'});
      for (const month of player.by_month) push('月份', name, month.month + '月', month, meta);
      if (data.query.scope !== 'external') {
        for (const opponent of data.players) {
          if (opponent.id !== id) push('相互交锋', name, opponent.name_zh, data.matrix[id][opponent.id],
            {id, itemId: opponent.id});
        }
      }
    }
    for (const event of data.tournaments) push('赛事清单', event.name, event.excluded ? '已排除' : '未排除',
      {total: event.unique_matches}, {id: event.id, note: event.appearances + ' 人次（排除前）'});
    for (const group of groups.groups) push('分组', group.name, groups.mode, group,
      {value: group.avg_games.toFixed(1), note: group.members.map(player => player.name_zh).join('、')});
    for (const duel of groups.duels) push('组间交锋', duel.from, duel.to, duel);
    for (const card of data.leaderboards) push('单项之最', card.player_name, card.label, {},
      {id: card.player_id, value: card.value, note: card.display});
    push('统计说明', '对局人次', '', {}, {value: data.cohort_totals.appearances_total});
    push('统计说明', '总对局数', '', {}, {value: data.cohort_totals.unique_matches_total});
    push('统计说明', '备注', '', {}, {note: footnote});
    download(new Blob(['\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')],
      {type: 'text/csv;charset=utf-8'}), '多棋手对比.csv');
  }

  function markdown({data, groups, footnote}) {
    const cell = value => String(value ?? '—').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const row = values => '| ' + values.map(cell).join(' | ') + ' |';
    const lines = ['# 多棋手对比 · ' + period(data.query), '',
      row(['棋手', '对局', '胜', '负', '胜率', '名次', '胜率变化（百分点）', '对手均分']),
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];
    for (const p of data.players) {
      const o = p.overall;
      lines.push(row([p.name_zh, o.total, o.wins, o.losses, pct(o.win_rate), o.rank,
        o.win_rate_delta_pp, p.opponent_strength.avg_rating]));
    }
    lines.push('', '## 分组对比', row(['分组', '棋手', '胜率', '人均对局']),
      '| --- | --- | ---: | ---: |');
    for (const g of groups.groups) lines.push(row([g.name, g.members.map(p => p.name_zh).join('、'),
      pct(g.win_rate), g.avg_games.toFixed(1)]));
    if (groups.duels.length) {
      lines.push('', row(['分组', '对手', '胜', '负', '局数']), '| --- | --- | ---: | ---: | ---: |');
      for (const g of groups.duels) lines.push(row([g.from, g.to, g.wins, g.losses, g.total]));
    }
    lines.push('', '> ' + cell(footnote));
    return lines.join('\n');
  }

  async function inlineFlags(root) {
    const cache = new Map();
    async function asDataUrl(url) {
      const response = await fetch(url);
      if (!response.ok) throw new Error('部分旗帜加载失败。');
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    }
    await Promise.all([...root.querySelectorAll('img')].map(async img => {
      if (img.src.startsWith('data:')) return;
      const url = img.src;
      if (!cache.has(url)) cache.set(url, asDataUrl(url));
      img.removeAttribute('srcset');
      img.src = await cache.get(url);
    }));
  }

  async function png(report, modules, isCurrent) {
    await document.fonts.ready;
    if (!isCurrent()) return false;
    const frame = document.createElement('div');
    frame.className = 'compare-export-frame';
    const title = document.createElement('h1');
    title.textContent = '多棋手对比 · ' + period(report.data.query);
    const copy = [...modules, $('compareFootnote')].map(source => source.cloneNode(true));
    for (const block of copy) {
      block.querySelectorAll('.compare-report-control').forEach(control => control.remove());
    }
    frame.append(title, ...copy);
    document.body.append(frame);
    const forceLight = Boolean(window.GoViewerPrefs?.get?.()?.exportLight);
    if (forceLight) document.body.classList.add('export-force-light');
    let snapshot, width, height;
    try {
      const names = [...frame.querySelectorAll('.dumbbell-name')];
      if (names.length) {
        const nameWidth = Math.min(Math.floor(frame.clientWidth * 0.4),
          Math.max(120, ...names.map(name => name.scrollWidth + 8)));
        for (const row of frame.querySelectorAll('.dumbbell-axis-row, .dumbbell-row')) {
          row.style.gridTemplateColumns = `${nameWidth}px minmax(10rem, 1fr) 14.5rem`;
        }
        for (const name of names) Object.assign(name.style, {
          whiteSpace: 'normal', overflow: 'visible', overflowWrap: 'anywhere', minWidth: '0'
        });
      }
      const missingWidth = Math.max(0, ...[...frame.querySelectorAll('.compare-table-scroll')]
        .map(table => table.scrollWidth - table.clientWidth));
      if (missingWidth) frame.style.width = (frame.offsetWidth + missingWidth + 4) + 'px';
      const watermark = window.GoViewerExportWatermark?.createHtmlFooter?.({
        width: Math.max(frame.scrollWidth, frame.offsetWidth),
        forceLight,
        paddingX: 4,
        hasUpperNote: true,
      });
      if (watermark) frame.append(watermark);
      width = Math.max(frame.scrollWidth, frame.offsetWidth);
      height = Math.max(frame.scrollHeight, frame.offsetHeight);
      snapshot = frame.cloneNode(true);
      const {copyElementStyle} = window.GoViewerExportStyle;
      copyElementStyle(frame, snapshot);
      const originals = frame.querySelectorAll('*');
      const copies = snapshot.querySelectorAll('*');
      originals.forEach((source, idx) => copyElementStyle(source, copies[idx]));
      Object.assign(snapshot.style, {position: 'static', left: 'auto', top: 'auto'});
    } finally {
      if (forceLight) document.body.classList.remove('export-force-light');
      frame.remove();
    }
    await inlineFlags(snapshot);
    if (!isCurrent()) return false;
    const html = new XMLSerializer().serializeToString(snapshot);
    const rawSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
      + '"><foreignObject width="100%" height="100%">' + html + '</foreignObject></svg>';
    const svg = await window.GoViewerExportStyle.embedTitleFont(rawSvg);
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    const scale = Math.min(2, 16380 / Math.max(width, height), Math.sqrt(32000000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('无法生成 PNG。');
    if (!isCurrent()) return false;
    download(blob, '多棋手对比.png');
    return true;
  }

  function bind({current, setStatus}) {
    const dialog = $('compareExportDialog');
    const controls = $('compareExportModules');
    const modules = [...document.querySelectorAll('[data-export-module]')];
    for (const [i, module] of modules.entries()) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = String(i);
      checkbox.checked = true;
      label.append(checkbox, ' ' + $(module.getAttribute('aria-labelledby')).textContent);
      controls.append(label);
    }
    const csvButton = $('btnCompareExportCsv');
    if (window.GoStatsDataClient.isPublic) csvButton?.remove();
    else if (csvButton) csvButton.onclick = () => {
      const report = current();
      if (report) exportCsv(report);
    };
    $('btnCompareCopyMd').onclick = async () => {
      const report = current();
      if (!report || spoilersHidden()) return;
      const text = markdown(report);
      try {
        await navigator.clipboard.writeText(text);
        if (current()?.data === report.data) setStatus('已复制 Markdown。');
      } catch (_) {
        if (current()?.data !== report.data || spoilersHidden()) return;
        const field = $('compareMarkdownText');
        field.value = text;
        $('compareMarkdownDialog').showModal();
        field.select();
      }
    };
    $('btnCompareExportPng').onclick = () => { if (current() && !spoilersHidden()) dialog.showModal(); };
    const save = $('btnCompareSavePng');
    controls.onchange = () => { save.disabled = !controls.querySelector('input:checked'); };
    save.onclick = async () => {
      const report = current();
      const selected = [...controls.querySelectorAll('input:checked')].map(input => modules[Number(input.value)]);
      if (!report || !selected.length || spoilersHidden()) return;
      dialog.close();
      const button = $('btnCompareExportPng');
      button.disabled = true;
      const isCurrent = () => {
        const state = current();
        return !spoilersHidden() && state?.data === report.data && state.footnote === report.footnote
          && JSON.stringify(state.groups) === JSON.stringify(report.groups);
      };
      setStatus('正在生成图片…');
      try {
        if (await png(report, selected, isCurrent)) setStatus('已生成图片。');
        else if (current()?.data === report.data) setStatus('分组已更新，请重新导出。');
      } catch (error) {
        if (isCurrent()) setStatus(error.message || '图片生成失败，请稍后重试。', true);
      } finally {
        button.disabled = false;
      }
    };
  }

  window.GoCompareExport = {bind};
})();
