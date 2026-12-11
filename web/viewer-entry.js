/* Manual entry wizard: tournament/edition/roster/rounds/results, drafts and atomic submit. */
(function () {
  const M = window.GoViewerModel, E = M.escape;
  const dialog = document.getElementById('entryDialog');
  const body = document.getElementById('entryBody');
  const statusEl = document.getElementById('entryStatus');
  const draftState = document.getElementById('entryDraftState');
  const stepper = document.getElementById('entryStepper');
  const nextButton = document.getElementById('entryNext');
  const prevButton = document.getElementById('entryPrev');
  const submitButton = document.getElementById('entrySubmit');
  const STEPS = ['赛事', '届次', '参赛棋手', '赛段与对阵', '赛果', '预览提交'];
  const TOURNAMENTS = window.TOURNAMENTS_INDEX || [];
  const catalogCache = {options: null, editionsByTournament: new Map()};
  let optionsPromise = null;
  const editionPromises = new Map();

  function getKnownIndex() {
    return window.TOURNAMENTS_INDEX || TOURNAMENTS;
  }

  function findKnownTournamentShort(tid) {
    const opts = catalogCache.options || window.GoStatsDataClient?.getCachedOptions?.() || [];
    const hit = opts.find(item => item.id === tid);
    if (hit) return hit.short_name || hit.name_zh || hit.id;
    return getKnownIndex().find(item => item.tournament_id === tid)?.tournament_short || tid || '';
  }

  function getEditionsForTournament(tid) {
    const byId = new Map();
    const put = item => {
      if (item && item.id && !byId.has(item.id)) byId.set(item.id, item);
    };
    const cached = (tid && catalogCache.editionsByTournament.get(tid))
      || (tid && window.GoStatsDataClient?.getCachedTournamentEditions?.(tid));
    if (Array.isArray(cached)) cached.forEach(put);
    for (const item of getKnownIndex()) {
      if (!tid || item.tournament_id === tid) put(item);
    }
    return [...byId.values()];
  }

  async function ensureEntryOptions(rerender = false) {
    const dataClient = window.GoStatsDataClient;
    if (!dataClient || typeof dataClient.catalogOptions !== 'function') return [];
    const cached = dataClient.getCachedOptions?.();
    if (Array.isArray(cached) && cached.length) {
      catalogCache.options = cached;
      return cached;
    }
    if (!optionsPromise) {
      optionsPromise = dataClient.catalogOptions().then(res => {
        optionsPromise = null;
        const list = res?.tournaments || [];
        if (list.length) {
          catalogCache.options = list;
          if (rerender && dialog?.open) render();
        }
        return list;
      }).catch(() => {
        optionsPromise = null;
        return [];
      });
    }
    return optionsPromise;
  }

  async function ensureTournamentEditions(tid, rerender = false) {
    if (!tid) return [];
    const dataClient = window.GoStatsDataClient;
    if (!dataClient || typeof dataClient.tournamentEditions !== 'function') return [];
    const cached = dataClient.getCachedTournamentEditions?.(tid);
    if (Array.isArray(cached)) {
      catalogCache.editionsByTournament.set(tid, cached);
      window.GoStatsBoot?.mergeIndex?.(cached);
      return cached;
    }
    if (!editionPromises.has(tid)) {
      editionPromises.set(tid, dataClient.tournamentEditions(tid).then(res => {
        editionPromises.delete(tid);
        const list = res?.items || [];
        catalogCache.editionsByTournament.set(tid, list);
        if (list.length) window.GoStatsBoot?.mergeIndex?.(list);
        if (rerender && dialog?.open && state.tournament_id === tid) render();
        return list;
      }).catch(() => {
        editionPromises.delete(tid);
        return [];
      }));
    }
    return editionPromises.get(tid);
  }
  let state = null, drafts = [], busy = false, metadata = null;
  const $ = id => document.getElementById(id);

  async function api(path, options = {}) {
    const headers = new Headers(options.headers); headers.set('X-Viewer-Compact', 'players-v1');
    const response = await fetch(path, {cache: 'no-store', ...options, headers});
    let data;
    try { data = await response.json(); } catch (_) { throw new Error('请双击 start_viewer.bat 启动本地服务后再使用新增比赛。'); }
    if (!response.ok) { const error = new Error(data.error || '操作失败。'); error.status = response.status; error.data = data; throw error; }
    return data;
  }
  function escapeAttr(value) { return E(value ?? ''); }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function blankState() {
    return {
      id: null, step: 1, mode: 'existing_tournament', tournament_id: '', edition_id: '', team_mode: false,
      tournament: {name_zh: '', short_name: '', category: 'world', status: 'active', host_associations: '', start_year: '', end_year: '', sponsor_history: '', notes: ''},
      edition: {edition_number: '', year: new Date().getFullYear(), start_date: '', end_date: '', finals_type: '单局', draw_policy: 'fixed', bracket_size: '', bye_count: '', rules: '', komi: '', time_limit: '', sponsor_title: '', notes: '', has_third_place_match: 0},
      location: '', participants: [], rounds: [], teams: [], ties: [], label: ''
    };
  }
  function tournamentOptions(selected) {
    const seen = new Map();
    const opts = catalogCache.options || window.GoStatsDataClient?.getCachedOptions?.();
    if (Array.isArray(opts)) {
      for (const item of opts) {
        if (item && item.id && !seen.has(item.id)) seen.set(item.id, item.short_name || item.name_zh || item.id);
      }
    }
    for (const item of getKnownIndex()) {
      if (item && item.tournament_id && !seen.has(item.tournament_id)) {
        seen.set(item.tournament_id, item.tournament_short || item.tournament_name || item.tournament_id);
      }
    }
    if (selected && !seen.has(selected)) seen.set(selected, findKnownTournamentShort(selected));
    return [...seen].map(([id, name]) => `<option value="${E(id)}"${id === selected ? ' selected' : ''}>${E(name)}</option>`).join('');
  }
  function editionOptions(tournamentId, selected) {
    return '<option value="">请选择届次</option>' + getEditionsForTournament(tournamentId)
      .sort((a, b) => (b.year || 0) - (a.year || 0) || (b.edition_number ?? -1) - (a.edition_number ?? -1) || (b.seq || 0) - (a.seq || 0))
      .map(item => `<option value="${E(item.id)}"${item.id === selected ? ' selected' : ''}>${E(M.editionListTitle(item))}${item.edition_number != null ? `（${item.year}）` : ''}</option>`).join('');
  }
  function playerById(id) { return (metadata?.players || []).find(p => p.id === id); }
  function playerName(id) { const p = playerById(id); return p ? p.name_zh : (id || '待定'); }
  function allPlayerOptions(selected, allowEmpty = true) {
    const list = (metadata?.players || []).slice().sort((a, b) => a.name_zh.localeCompare(b.name_zh, 'zh-CN'));
    return (allowEmpty ? '<option value="">待定</option>' : '') + list.map(p => `<option value="${E(p.id)}"${p.id === selected ? ' selected' : ''}>${E(p.name_zh)}${p.name_native && p.name_native !== p.name_zh ? ' · ' + E(p.name_native) : ''}</option>`).join('');
  }

  function renderStepper() {
    stepper.innerHTML = STEPS.map((name, index) => `<button type="button" class="entry-step${state.step === index + 1 ? ' active' : state.step > index + 1 ? ' done' : ''}" data-entry-step="${index + 1}">${index + 1}. ${name}</button>`).join('');
  }
  function bindValues() {
    for (const input of body.querySelectorAll('[data-bind]')) {
      const update = () => setPath(input.dataset.bind, input.type === 'checkbox' ? input.checked : input.value);
      input.addEventListener('input', update);
      input.addEventListener('change', update);
    }
  }
  function setPath(path, value) {
    const parts = path.split('.'); let target = state;
    for (const part of parts.slice(0, -1)) target = target[part] = target[part] || {};
    target[parts.at(-1)] = value;
    state.dirty = true;
  }
  function bindMode() {
    body.querySelectorAll('[data-entry-mode]').forEach(input => input.addEventListener('change', () => {
      state.mode = input.value;

      render();
    }));
    const tournament = body.querySelector('[data-entry-tournament]');
    if (tournament) tournament.addEventListener('change', () => {
      state.tournament_id = tournament.value;
      state.edition.edition_number = '';
      state.edition_id = '';
      ensureTournamentEditions(state.tournament_id, true);
      render();
    });
    const edition = body.querySelector('[data-entry-edition]');
    if (edition) edition.addEventListener('change', () => {
      state.edition_id = edition.value;
      const item = getEditionsForTournament(state.tournament_id).find(entry => entry.id === edition.value)
        || getKnownIndex().find(entry => entry.id === edition.value);
      if (item) { state.edition.edition_number = item.edition_number; state.edition.year = item.year; }
      render();
    });
  }
  function stepOne() {
    return `<section class="entry-section">
      <h4>录入方式</h4>
      <div class="entry-mode-grid">
        ${[['existing_tournament', '为现有赛事新增一届'], ['new_tournament', '创建新赛事并录入首届'], ['existing_edition', '为已有届次补充赛段或对局']].map(([value, label]) =>
          `<label class="entry-mode"><input type="radio" name="entryMode" value="${value}" data-entry-mode ${state.mode === value ? 'checked' : ''}><span>${label}</span></label>`).join('')}
      </div>
      ${drafts.length ? `<div class="entry-drafts"><h4>继续草稿</h4>${drafts.map(item => `<button type="button" class="btn" data-entry-draft="${E(item.id)}">${E(item.label || '未命名草稿')}<small>${E((item.updated_at || '').slice(0, 16).replace('T', ' '))}</small></button>`).join('')}</div>` : ''}
      ${state.mode === 'new_tournament' ? `<div class="entry-grid">
        <label>赛事全名 *<input data-bind="tournament.name_zh" value="${escapeAttr(state.tournament.name_zh)}" placeholder="例如：新国际围棋赛"></label>
        <label>赛事简称 *<input data-bind="tournament.short_name" value="${escapeAttr(state.tournament.short_name)}" placeholder="目录中显示的名称"></label>
        <label>赛事分类<select data-bind="tournament.category"><option value="world"${state.tournament.category === 'world' ? ' selected' : ''}>世界大赛</option><option value="women_world"${state.tournament.category === 'women_world' ? ' selected' : ''}>女子世界大赛</option><option value="international"${state.tournament.category === 'international' ? ' selected' : ''}>其他国际比赛</option><option value="domestic"${state.tournament.category === 'domestic' ? ' selected' : ''}>国内比赛</option><option value="archive_only"${state.tournament.category === 'archive_only' ? ' selected' : ''}>仅赛事档案</option></select></label>
        <label>赛事状态<select data-bind="tournament.status"><option value="active"${state.tournament.status === 'active' ? ' selected' : ''}>现行赛事</option><option value="defunct"${state.tournament.status === 'defunct' ? ' selected' : ''}>历史已终结</option></select></label>
        <label>创办年份<input type="number" data-bind="tournament.start_year" value="${escapeAttr(state.tournament.start_year)}"></label>
        <label>主办棋院<input data-bind="tournament.host_associations" value="${escapeAttr(state.tournament.host_associations)}"></label>
        <label class="entry-wide">赞助题名变化<textarea data-bind="tournament.sponsor_history">${E(state.tournament.sponsor_history)}</textarea></label>
        <label class="entry-wide">赛事备注<textarea data-bind="tournament.notes">${E(state.tournament.notes)}</textarea></label>
      </div>` : state.mode === 'existing_edition' ? `<div class="entry-grid">
        <label>赛事<select data-entry-tournament>${tournamentOptions(state.tournament_id)}</select></label>
        <label class="entry-wide">已有届次<select data-entry-edition>${editionOptions(state.tournament_id, state.edition_id)}</select></label>
      </div><p class="editor-help">补充模式只新增赛段、对局与参赛名单，不修改该届既有汇总字段。</p>` : `<div class="entry-grid">
        <label class="entry-wide">选择赛事<select data-entry-tournament>${tournamentOptions(state.tournament_id)}</select></label>
      </div>`}
    </section>`;
  }
  function stepTwo() {
    const disabled = state.mode === 'existing_edition';
    return `<section class="entry-section">
      <h4>届次资料</h4>
      ${disabled ? '<p class="editor-help">正在补充已有届次；届次本身资料保持原样，只录入新的赛段和对局。</p>' : `<div class="entry-grid">
        <label>届数（不确定可留空）<input type="number" min="1" data-bind="edition.edition_number" value="${escapeAttr(state.edition.edition_number ?? '')}"></label>
        <label>年份<input type="number" data-bind="edition.year" value="${escapeAttr(state.edition.year)}"></label>
        <label>开始日期<input type="date" data-bind="edition.start_date" value="${escapeAttr(state.edition.start_date)}"></label>
        <label>结束日期<input type="date" data-bind="edition.end_date" value="${escapeAttr(state.edition.end_date)}"></label>
        <label>比赛地点<input data-bind="location" value="${escapeAttr(state.location)}" placeholder="应用于本次新建赛段"></label>
        <label>决赛赛制<select data-bind="edition.finals_type">${['单局', '三番棋', '五番棋', '待定'].map(value => `<option${state.edition.finals_type === value ? ' selected' : ''}>${value}</option>`).join('')}</select></label>
        <label>后续抽签方式<select data-bind="edition.draw_policy"><option value="fixed"${state.edition.draw_policy === 'fixed' ? ' selected' : ''}>固定签位，不重新抽签</option><option value="redraw"${state.edition.draw_policy === 'redraw' ? ' selected' : ''}>后续重新抽签</option><option value="unknown"${state.edition.draw_policy === 'unknown' ? ' selected' : ''}>尚未核实</option></select></label>
        <label>参赛人数<input type="number" min="1" data-bind="edition.bracket_size" value="${escapeAttr(state.edition.bracket_size)}" placeholder="留空按名单人数"></label>
        <label>轮空人数<input type="number" min="0" data-bind="edition.bye_count" value="${escapeAttr(state.edition.bye_count)}" placeholder="留空自动计算"></label>
        <label>规则<input data-bind="edition.rules" value="${escapeAttr(state.edition.rules)}"></label>
        <label>贴目<input data-bind="edition.komi" value="${escapeAttr(state.edition.komi)}"></label>
        <label>用时<input data-bind="edition.time_limit" value="${escapeAttr(state.edition.time_limit)}"></label>
        <label>当届赞助题名<input data-bind="edition.sponsor_title" value="${escapeAttr(state.edition.sponsor_title)}"></label>
        <label class="entry-wide">届次备注<textarea data-bind="edition.notes">${E(state.edition.notes)}</textarea></label>
      </div>`}
    </section>`;
  }
  function stepThree() {
    const selected = state.participants.map(id => `<li><span>${E(playerName(id))}</span><button type="button" class="btn btn-small" data-entry-remove-player="${E(id)}">移除</button></li>`).join('');
    return `<section class="entry-section">
      <h4>参赛棋手</h4>
      <div class="entry-participant-tools">
        <input type="search" id="entryPlayerSearch" placeholder="搜索中文、原文或别名" autocomplete="off">
        <button type="button" class="btn edit-only" id="entryCreatePlayer">新建人物</button>
        <span class="editor-help">已选 ${state.participants.length} 人；未知内容可以留空。</span>
      </div>
      <div class="entry-participant-columns">
        <div><h5>搜索结果</h5><div id="entryPlayerResults" class="entry-player-results"></div></div>
        <div><h5>已选名单</h5><ul id="entrySelectedPlayers" class="entry-selected-players">${selected || '<li class="editor-help">尚未选择棋手。</li>'}</ul></div>
      </div>
      <label class="entry-check"><input type="checkbox" data-bind="team_mode" ${state.team_mode ? 'checked' : ''}> 团体赛（可管理队伍与成员；队伍与场次在本步骤下方设置）</label>
      ${state.team_mode ? teamEditor() : ''}
    </section>`;
  }
  function teamEditor() {
    return `<div class="entry-team-editor"><h5>团体队伍</h5>
      <button type="button" class="btn" data-entry-add-team>添加队伍</button>
      ${state.teams.map((team, index) => `<div class="entry-team-row">
        <input data-team-field="name_zh" data-team-index="${index}" value="${escapeAttr(team.name_zh)}" placeholder="队伍名称">
        <input data-team-field="region" data-team-index="${index}" value="${escapeAttr(team.region)}" placeholder="地区代码，如 CHN">
        <select data-team-member data-team-index="${index}" multiple size="4">${state.participants.map(id => `<option value="${E(id)}"${(team.members || []).includes(id) ? ' selected' : ''}>${E(playerName(id))}</option>`).join('')}</select>
        <button type="button" class="btn btn-small" data-entry-remove-team="${index}">移除</button>
      </div>`).join('') || '<p class="editor-help">尚未添加队伍；团体赛需至少两支队伍。</p>'}
      <p class="editor-help">团体场次与逐台赛果可在第四、五步手工建立；不会自动套用个人单败淘汰。</p>
    </div>`;
  }
  function stepFour() {
    return `<section class="entry-section">
      <h4>赛段与对阵</h4>
      <div class="entry-round-tools">
        ${state.edition.draw_policy === 'fixed' && !state.team_mode ? '<button type="button" class="btn btn-gold" id="entryGenerateBracket">按参赛人数生成单败淘汰对阵</button>' : '<span class="editor-help">当前为重新抽签或团体赛：请手工建立赛段和对局，不会自动臆造晋级关系。</span>'}
        <button type="button" class="btn" data-entry-add-round>添加赛段</button>
        <span class="editor-help">生成后仍可手工修改双方、黑白和赛段资料；轮空不生成对局。</span>
      </div>
      <div class="entry-rounds">${state.rounds.map((round, roundIndex) => roundEditor(round, roundIndex)).join('') || '<p class="editor-help">尚未建立赛段。可以先只录名单，或保存草稿稍后继续。</p>'}</div>
    </section>`;
  }
  function roundEditor(round, roundIndex) {
    const laterMatches = [];
    for (const later of state.rounds.filter(item => item.round_order > round.round_order)) {
      for (const match of later.matches) laterMatches.push({key: match.key, label: `${later.round_name} · ${match.bracket_code || match.key}`});
    }
    return `<article class="entry-round-card">
      <div class="entry-round-head">
        <input data-round-field="round_name" data-round-index="${roundIndex}" value="${escapeAttr(round.round_name)}" placeholder="赛段名称，如八强">
        <input type="number" data-round-field="round_order" data-round-index="${roundIndex}" value="${escapeAttr(round.round_order)}" title="赛段顺序">
        <input data-round-field="date_range" data-round-index="${roundIndex}" value="${escapeAttr(round.date_range)}" placeholder="日期范围">
        <input data-round-field="location" data-round-index="${roundIndex}" value="${escapeAttr(round.location)}" placeholder="地点">
        <button type="button" class="btn btn-small" data-entry-add-match="${roundIndex}">添加对局</button>
        <button type="button" class="btn btn-small btn-danger" data-entry-remove-round="${roundIndex}">移除赛段</button>
      </div>
      <table class="entry-match-table"><thead><tr><th>编号</th><th>棋手一</th><th>棋手二</th><th>黑白</th><th>晋级到</th><th>位置</th><th>操作</th></tr></thead><tbody>
      ${round.matches.map((match, matchIndex) => `<tr>
        <td><input data-match-field="bracket_code" data-round-index="${roundIndex}" data-match-index="${matchIndex}" value="${escapeAttr(match.bracket_code)}" placeholder="R1-01"></td>
        <td><select data-match-field="p1" data-round-index="${roundIndex}" data-match-index="${matchIndex}">${allPlayerOptions(match.p1)}</select></td>
        <td><select data-match-field="p2" data-round-index="${roundIndex}" data-match-index="${matchIndex}">${allPlayerOptions(match.p2)}</select></td>
        <td><select data-match-field="color" data-round-index="${roundIndex}" data-match-index="${matchIndex}">${[['unknown', '未知'], ['p1_black', '棋手一执黑'], ['p2_black', '棋手二执黑']].map(([value, label]) => `<option value="${value}"${match.color === value ? ' selected' : ''}>${label}</option>`).join('')}</select></td>
        <td><select data-match-field="next_key" data-round-index="${roundIndex}" data-match-index="${matchIndex}"><option value="">无</option>${laterMatches.map(item => `<option value="${E(item.key)}"${match.next_key === item.key ? ' selected' : ''}>${E(item.label)}</option>`).join('')}</select></td>
        <td><select data-match-field="next_slot" data-round-index="${roundIndex}" data-match-index="${matchIndex}">${[['participant_1', '棋手一'], ['participant_2', '棋手二']].map(([value, label]) => `<option value="${value}"${match.next_slot === value ? ' selected' : ''}>${label}</option>`).join('')}</select></td>
        <td><button type="button" class="btn btn-small btn-danger" data-entry-remove-match="${roundIndex}:${matchIndex}">移除</button></td>
      </tr>`).join('') || '<tr><td colspan="7" class="editor-help">本赛段还没有对局。</td></tr>'}
      </tbody></table>
      ${round.schedule_note ? `<p class="editor-help">赛程附注：${E(round.schedule_note)}</p>` : ''}
    </article>`;
  }
  function stepFive() {
    const rows = [];
    state.rounds.forEach((round, roundIndex) => round.matches.forEach((match, matchIndex) => rows.push({round, roundIndex, match, matchIndex})));
    return `<section class="entry-section">
      <h4>赛果（可全部留空，保存为待赛）</h4>
      <p class="editor-help">黑白未知时只记录双方，不强行指定黑白；未结束的赛事不需要填写冠军、亚军或完整赛果。</p>
      ${rows.length ? `<table class="entry-result-table"><thead><tr><th>赛段</th><th>对局</th><th>双方</th><th>状态</th><th>胜者</th><th>结果类型</th><th>具体赛果</th></tr></thead><tbody>
        ${rows.map(item => resultRow(item)).join('')}
      </tbody></table>` : '<p class="editor-help">尚未建立对局；可以只录名单或保存草稿。</p>'}
    </section>`;
  }
  function resultRow({round, roundIndex, match, matchIndex}) {
    return `<tr>
      <td>${E(round.round_name)}</td><td>${E(match.bracket_code || match.key)}</td>
      <td>${E(playerName(match.p1))} / ${E(playerName(match.p2))}</td>
      <td><select data-result-field="status" data-round-index="${roundIndex}" data-match-index="${matchIndex}">${[['scheduled', '待赛'], ['decided', '有胜负'], ['no_result', '无胜负'], ['pending', '赛果待补']].map(([value, label]) => `<option value="${value}"${(match.status || 'scheduled') === value ? ' selected' : ''}>${label}</option>`).join('')}</select></td>
      <td><select data-result-field="winner" data-round-index="${roundIndex}" data-match-index="${matchIndex}"><option value="">未定</option><option value="p1"${match.winner === 'p1' ? ' selected' : ''}>${E(playerName(match.p1))}</option><option value="p2"${match.winner === 'p2' ? ' selected' : ''}>${E(playerName(match.p2))}</option></select></td>
      <td><select data-result-field="result_type" data-round-index="${roundIndex}" data-match-index="${matchIndex}"><option value="">自动</option>${['胜', '中盘胜', '不计点胜', '目数胜', '子数胜', '点数胜', '对手超时胜', '对手弃权胜', '对手犯规胜', '不战胜'].map(value => `<option${match.result_type === value ? ' selected' : ''}>${value}</option>`).join('')}</select></td>
      <td><input data-result-field="result_detail" data-round-index="${roundIndex}" data-match-index="${matchIndex}" value="${escapeAttr(match.result_detail)}" placeholder="留空按胜者生成"></td>
    </tr>`;
  }
  function stepSix() {
    return `<section class="entry-section">
      <h4>确认与校验</h4>
      <div id="entryValidation" class="entry-validation"><p class="editor-help">点击“正式提交”前会先执行完整校验；失败时不会写入任何记录。</p></div>
      <div class="entry-summary-grid">
        <div><strong>赛事</strong><span>${E(state.mode === 'new_tournament' ? state.tournament.name_zh : findKnownTournamentShort(state.tournament_id))}</span></div>
        <div><strong>届次</strong><span>${E(state.edition.edition_number ? '第' + state.edition.edition_number + '届' : '未填写')}</span></div>
        <div><strong>参赛</strong><span>${state.participants.length} 人</span></div>
        <div><strong>赛段 / 对局</strong><span>${state.rounds.length} / ${state.rounds.reduce((sum, round) => sum + round.matches.length, 0)}</span></div>
        <div><strong>决赛赛制</strong><span>${E(state.edition.finals_type || '单局')}</span></div>
        <div><strong>待赛</strong><span>${state.rounds.reduce((sum, round) => sum + round.matches.filter(match => (match.status || 'scheduled') === 'scheduled').length, 0)} 局</span></div>
      </div>
      <div class="entry-preview-list">${state.rounds.map(round => `<div><strong>${E(round.round_name)}</strong> ${round.matches.map(match => `${E(match.bracket_code || match.key)} ${E(playerName(match.p1))} / ${E(playerName(match.p2))}`).join('；') || '（无对局）'}</div>`).join('') || '<p class="editor-help">没有赛段和对局。</p>'}</div>
      <p class="editor-help">正式提交会写入数据库、修改历史和页面数据包；草稿不会进入赛事目录或冠军统计。</p>
    </section>`;
  }
  function render() {
    if (!state) return;
    renderStepper();
    body.innerHTML = [stepOne, stepTwo, stepThree, stepFour, stepFive, stepSix][state.step - 1]();
    bindValues(); bindMode(); bindStepSpecific();
    prevButton.hidden = state.step === 1;
    nextButton.hidden = state.step === 6;
    submitButton.hidden = state.step !== 6;
    draftState.textContent = state.id ? `草稿：${state.id}` : (state.dirty ? '有未保存的录入内容' : '未保存');
    dialog.dataset.step = String(state.step);
  }
  function bindStepSpecific() {
    if (state.step === 1) {
      body.querySelectorAll('[data-entry-draft]').forEach(button => button.onclick = () => loadDraft(button.dataset.entryDraft));
    }
    if (state.step === 3) {
      const teamToggle = body.querySelector('[data-bind="team_mode"]');
      if (teamToggle) teamToggle.onchange = () => { state.team_mode = teamToggle.checked; render(); };
      const search = $('entryPlayerSearch');
      const results = $('entryPlayerResults');
      const renderResults = () => {
        const query = search.value.trim();
        const list = (metadata?.players || []).filter(p => !state.participants.includes(p.id) && (!query || M.matchesPlayerQuery(p, query, metadata.playerAliases || {}))).slice(0, 60);
        results.innerHTML = list.map(p => `<button type="button" class="entry-player-option" data-entry-add-player="${E(p.id)}">${window.GoViewerFlags.html({nationality: p.nationality})}${E(p.name_zh)}${p.name_native && p.name_native !== p.name_zh ? `<small>${E(p.name_native)}</small>` : ''}</button>`).join('') || '<p class="editor-help">没有匹配的棋手。</p>';
      };
      renderResults(); search.oninput = renderResults;
      results.onclick = event => { const button = event.target.closest('[data-entry-add-player]'); if (button) { state.participants.push(button.dataset.entryAddPlayer); state.dirty = true; render(); } };
      $('entrySelectedPlayers').onclick = event => { const button = event.target.closest('[data-entry-remove-player]'); if (button) { state.participants = state.participants.filter(id => id !== button.dataset.entryRemovePlayer); state.dirty = true; render(); } };
      $('entryCreatePlayer').onclick = () => window.GoViewerEditor.openCreatePlayer({onCreated: record => { state.participants.push(record.id); state.dirty = true; render(); }});
      body.querySelectorAll('[data-entry-add-team]').forEach(button => button.onclick = () => { state.teams.push({name_zh: '', region: '', members: []}); state.dirty = true; render(); });
      body.querySelectorAll('[data-entry-remove-team]').forEach(button => button.onclick = () => { state.teams.splice(Number(button.dataset.entryRemoveTeam), 1); state.dirty = true; render(); });
      body.querySelectorAll('[data-team-field]').forEach(input => input.onchange = () => { state.teams[Number(input.dataset.teamIndex)][input.dataset.teamField] = input.value; state.dirty = true; });
      body.querySelectorAll('[data-team-member]').forEach(select => select.onchange = () => { state.teams[Number(select.dataset.teamIndex)].members = [...select.selectedOptions].map(option => option.value); state.dirty = true; });
    }
    if (state.step === 4) {
      const generate = $('entryGenerateBracket'); if (generate) generate.onclick = () => { generateBracket(); render(); };
      body.querySelectorAll('[data-entry-add-round]').forEach(button => button.onclick = () => { state.rounds.push({key: 'r' + (state.rounds.length + 1), round_name: '', round_order: state.rounds.length + 1, date_range: '', location: state.location, schedule_note: '', matches: []}); state.dirty = true; render(); });
      body.querySelectorAll('[data-entry-remove-round]').forEach(button => button.onclick = () => { state.rounds.splice(Number(button.dataset.entryRemoveRound), 1); state.dirty = true; render(); });
      body.querySelectorAll('[data-entry-add-match]').forEach(button => button.onclick = () => { const round = state.rounds[Number(button.dataset.entryAddMatch)]; round.matches.push(newMatch(round, round.matches.length)); state.dirty = true; render(); });
      body.querySelectorAll('[data-entry-remove-match]').forEach(button => button.onclick = () => { const [r, m] = button.dataset.entryRemoveMatch.split(':').map(Number); state.rounds[r].matches.splice(m, 1); state.dirty = true; render(); });
      body.querySelectorAll('[data-round-field]').forEach(input => input.onchange = () => { state.rounds[Number(input.dataset.roundIndex)][input.dataset.roundField] = input.value; state.dirty = true; });
      body.querySelectorAll('[data-match-field]').forEach(input => input.onchange = () => { state.rounds[Number(input.dataset.roundIndex)].matches[Number(input.dataset.matchIndex)][input.dataset.matchField] = input.value; state.dirty = true; });
    }
    if (state.step === 5) {
      body.querySelectorAll('[data-result-field]').forEach(input => input.onchange = () => {
        const match = state.rounds[Number(input.dataset.roundIndex)].matches[Number(input.dataset.matchIndex)];
        match[input.dataset.resultField] = input.value; state.dirty = true;
        if (input.dataset.resultField === 'status' && input.value !== 'decided') match.winner = '';
      });
    }
    if (state.step === 6) validatePreview();
  }
  function newMatch(round, index) {
    return {key: `${round.key}m${index + 1}`, bracket_code: '', p1: '', p2: '', color: 'unknown', status: 'scheduled', winner: '', result_type: '', result_detail: '', next_key: '', next_slot: 'participant_1'};
  }
  function powerOfTwo(value) { let size = 1; while (size < value) size *= 2; return size; }
  function roundNames(count) {
    const names = ['决赛', '半决赛', '八强', '十六强', '三十二强', '六十四强', '一百二十八强'];
    return Array.from({length: count}, (_, index) => names[count - 1 - index] || `第${index + 1}轮`);
  }
  function generateBracket() {
    const players = [...new Set(state.participants)];
    if (players.length < 2) { statusEl.textContent = '至少需要两名参赛棋手才能生成对阵。'; return; }
    const size = powerOfTwo(players.length);
    const byes = size - players.length;
    const slots = Array(size).fill(null);
    // Byes go to the first seeds: one player in each of the first pairs, no opponent.
    let playerIndex = 0;
    for (let index = 0; index < byes; index++) slots[index * 2] = players[playerIndex++];
    for (let index = byes * 2; index < size; index++) slots[index] = players[playerIndex++] || null;
    const roundsCount = Math.log2(size);
    const names = roundNames(roundsCount);
    const rounds = Array.from({length: roundsCount}, (_, index) => ({key: `r${index + 1}`, round_name: names[index], round_order: index + 1, date_range: '', location: state.location, schedule_note: '', matches: []}));
    const byKey = new Map();
    let current = slots.slice();
    for (let level = 0; level < roundsCount; level++) {
      const round = rounds[level];
      const next = [];
      for (let index = 0; index < current.length; index += 2) {
        const a = current[index], b = current[index + 1];
        if (!a && !b) { next.push(null); continue; }
        if (!a || !b) { next.push(a || b); continue; }
        const match = newMatch(round, round.matches.length);
        match.p1 = typeof a === 'string' ? a : '';
        match.p2 = typeof b === 'string' ? b : '';
        match.bracket_code = `${round.round_name}-${String(round.matches.length + 1).padStart(2, '0')}`;
        round.matches.push(match); byKey.set(match.key, match);
        if (a && typeof a === 'object' && byKey.get(a.source)) { byKey.get(a.source).next_key = match.key; byKey.get(a.source).next_slot = 'participant_1'; }
        if (b && typeof b === 'object' && byKey.get(b.source)) { byKey.get(b.source).next_key = match.key; byKey.get(b.source).next_slot = 'participant_2'; }
        next.push({source: match.key});
      }
      current = next;
    }
    const games = state.edition.finals_type === '三番棋' ? 3 : state.edition.finals_type === '五番棋' ? 5 : 1;
    const final = rounds.at(-1);
    if (games > 1 && final.matches.length === 1) {
      const base = final.matches[0];
      for (let index = 2; index <= games; index++) {
        const extra = newMatch(final, final.matches.length);
        extra.p1 = base.p1; extra.p2 = base.p2; extra.bracket_code = `决赛-${String(index).padStart(2, '0')}`;
        final.matches.push(extra);
      }
    }
    state.rounds = rounds;
    state.edition.bracket_size = state.edition.bracket_size || players.length;
    state.edition.bye_count = byes;
    state.dirty = true;
    statusEl.textContent = `已生成 ${rounds.length} 个赛段、${rounds.reduce((sum, round) => sum + round.matches.length, 0)} 局；${byes} 人轮空。`;
  }
  function payload() {
    const edition = clone(state.edition);
    for (const key of ['edition_number', 'year', 'bracket_size', 'bye_count']) if (edition[key] === '') delete edition[key];
    return {
      mode: state.mode, tournament_id: state.tournament_id, edition_id: state.edition_id,
      step: state.step,
      tournament: clone(state.tournament), edition, location: state.location,
      participants: [...state.participants], rounds: clone(state.rounds), teams: clone(state.teams), ties: clone(state.ties)
    };
  }
  async function validatePreview() {
    const box = $('entryValidation'); if (!box) return null;
    box.innerHTML = '<p class="editor-help">正在执行完整校验…</p>';
    try {
      const result = await api('/api/entry/validate', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({payload: payload()})});
      box.innerHTML = `${result.errors.length ? `<div class="entry-errors"><strong>必须修复（${result.errors.length}）</strong><ul>${result.errors.map(item => `<li>${E(item)}</li>`).join('')}</ul></div>` : '<p class="entry-ok">校验通过：可以正式提交。</p>'}
        ${result.warnings.length ? `<div class="entry-warnings"><strong>可以保留的提示（${result.warnings.length}）</strong><ul>${result.warnings.map(item => `<li>${E(item)}</li>`).join('')}</ul></div>` : ''}`;
      return result;
    } catch (error) {
      box.innerHTML = `<p class="editor-error">${E(error.message)}</p>`; return null;
    }
  }
  async function submitEntry() {
    if (busy) return;
    busy = true; submitButton.disabled = true; statusEl.textContent = '正在完整校验并写入数据库…';
    try {
      const result = await api('/api/entry/submit', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({payload: payload()})});
      if (result.snapshot) { try { window.refreshViewerData(result.snapshot); } catch (_) {} }
      if (result.edition_id) window.GoViewerNavigate?.loadEdition(result.edition_id);
      if (state.id) { try { await api('/api/drafts/delete', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({id: state.id})}); } catch (_) {} }
      state.id = null;
      statusEl.textContent = result.message || '比赛已写入。';
      state.dirty = false; if (dialog.open) dialog.close();
      document.getElementById('editModeStatus').textContent = result.message || '比赛已写入数据库。';
      if (result.warnings?.length) console.info('录入提示', result.warnings);
    } catch (error) {
      statusEl.textContent = error.message;
      if (error.data?.errors) statusEl.textContent += ' ' + error.data.errors.join('；');
    } finally { busy = false; submitButton.disabled = false; }
  }
  async function saveDraft() {
    if (!state || busy) return;
    busy = true; statusEl.textContent = '正在保存草稿…';
    try {
      const result = await api('/api/drafts', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Editor-Token': metadata.token}, body: JSON.stringify({id: state.id, kind: 'entry', label: `${state.tournament.short_name || state.tournament.name_zh || state.tournament_id || '未命名赛事'} ${state.edition.edition_number ? '第' + state.edition.edition_number + '届' : ''}`, payload: payload()})});
      state.id = result.draft.id; state.dirty = false;
      draftState.textContent = `草稿已保存：${state.id}`;
      statusEl.textContent = result.message;
    } catch (error) { statusEl.textContent = error.message; }
    finally { busy = false; }
  }
  async function loadDraft(id) {
    if (busy) return;
    busy = true; statusEl.textContent = '正在读取草稿…';
    try {
      const draft = await api('/api/drafts/' + encodeURIComponent(id));
      const payloadData = draft.payload || {};
      const base = blankState();
      base.id = draft.id; base.mode = payloadData.mode || base.mode;
      base.step = Math.min(6, Math.max(1, Number(payloadData.step) || 1));
      base.tournament_id = payloadData.tournament_id || '';
      base.edition_id = payloadData.edition_id || '';
      base.tournament = {...base.tournament, ...(payloadData.tournament || {})};
      base.edition = {...base.edition, ...(payloadData.edition || {})};
      base.location = payloadData.location || '';
      base.participants = payloadData.participants || [];
      base.rounds = payloadData.rounds || [];
      base.teams = payloadData.teams || [];
      base.ties = payloadData.ties || [];
      state = base; state.dirty = false; render();
      statusEl.textContent = '已恢复草稿；草稿不会进入正式赛事目录。';
    } catch (error) { statusEl.textContent = error.message; }
    finally { busy = false; }
  }
  async function openEntry(options = {}) {
    metadata = window.GoViewerEditor?.metadata?.();
    if (!metadata) { document.getElementById('editModeStatus').textContent = '请先开启编辑模式。'; return; }
    state = blankState();
    const [draftRes, optList] = await Promise.all([
      api('/api/drafts').catch(() => ({drafts: []})),
      ensureEntryOptions(false),
    ]);
    drafts = draftRes?.drafts || [];
    const first = getKnownIndex()[0];
    const firstOpt = optList?.[0];
    if (first || firstOpt) {
      state.tournament_id = first?.tournament_id || firstOpt.id;
      state.edition.edition_number = '';
      state.edition.year = new Date().getFullYear();
    }
    if (options.draftId) await loadDraft(options.draftId);
    if (state.tournament_id) await ensureTournamentEditions(state.tournament_id, false);
    if (!dialog.open) dialog.showModal();
    render(); statusEl.textContent = '';
    body.querySelector('input,select,button')?.focus();
  }
  async function closeEntry() {
    if (state?.dirty) {
      const confirmed = await window.GoViewerEditor.confirmDiscard?.() ?? true;
      if (!confirmed) return;
    }
    dialog.close();
  }
  document.getElementById('btnEntry').onclick = () => openEntry();
  document.getElementById('entryClose').onclick = closeEntry;
  document.getElementById('entryCancel').onclick = closeEntry;
  document.getElementById('entrySaveDraft').onclick = saveDraft;
  document.getElementById('entryPrev').onclick = () => { state.step = Math.max(1, state.step - 1); render(); };
  document.getElementById('entryNext').onclick = async () => {
    if (state.step === 1) {
      if (state.mode === 'new_tournament' && (!state.tournament.name_zh.trim() || !state.tournament.short_name.trim())) { statusEl.textContent = '请填写赛事全名和简称。'; return; }
      if (state.mode !== 'new_tournament' && !state.tournament_id) { statusEl.textContent = '请选择赛事。'; return; }
      if (state.mode === 'existing_edition' && !state.edition_id) { statusEl.textContent = '请选择要补充的届次。'; return; }

    }

    state.step = Math.min(6, state.step + 1); render();
  };
  document.getElementById('entrySubmit').onclick = submitEntry;
  stepper.addEventListener('click', event => { const button = event.target.closest('[data-entry-step]'); if (button) { const target = Number(button.dataset.entryStep); if (target <= state.step) { state.step = target; render(); } } });
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeEntry(); });
  window.GoViewerEntry = {open: openEntry, state: () => state, validate: validatePreview};
})();
