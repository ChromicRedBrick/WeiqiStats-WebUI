(() => {
  'use strict';

  const triggers = document.querySelectorAll('[data-about-data]');
  if (!triggers.length) return;
  let dialog, status, facts, retry, opener;
  let loading = false;
  let loaded = false;

  function createDialog() {
    const node = document.createElement('dialog');
    node.className = 'about-data-dialog';
    node.setAttribute('aria-labelledby', 'aboutDataTitle');
    node.innerHTML = `<h2 id="aboutDataTitle">关于数据</h2>
      <p>收录国内外围棋赛事、历届对局与棋谱，以及棋手档案和等级分。</p>
      <p role="status" data-status></p>
      <dl class="about-data-facts" hidden></dl>
      <form method="dialog" class="about-data-actions">
        <button class="btn" data-retry type="button" hidden>重试</button>
        <button class="btn" autofocus>关闭</button>
      </form>`;
    document.body.append(node);
    node.addEventListener('close', () => opener?.focus());
    return node;
  }

  function appendFact(label, value) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    row.append(term, detail);
    facts.append(row);
  }

  async function load() {
    if (loading || loaded) return;
    loading = true;
    status.textContent = '正在读取资料总量…';
    retry.hidden = true;
    const publicMode = window.GO_STATS_DATA_MODE === 'public'
      || !!document.querySelector('meta[name="go-stats-search-mode"][content="public"]');
    try {
      const response = await fetch(publicMode ? '/api/v1/version' : '/api/page-data/bootstrap?compact=1');
      if (!response.ok) throw new Error();
      const data = await response.json();
      const stats = publicMode ? data.records : data.stats;
      const counts = [['赛事', 'tournaments', ' 项'], ['届次', 'editions', ' 届'], ['对局', 'matches', ' 局']];
      if (!stats || !counts.every(([, key]) => Number.isSafeInteger(stats[key]) && stats[key] >= 0)) throw new Error();
      const timestamp = publicMode ? data.built_at || data.created_at : data.generated_at;
      const date = timestamp ? new Date(timestamp) : null;
      for (const [label, key, unit] of counts) appendFact(label, stats[key].toLocaleString('zh-CN') + unit);
      if (date && Number.isFinite(date.getTime())) {
        const value = new Intl.DateTimeFormat('zh-CN', {
          timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        }).format(date);
        appendFact(publicMode ? '版本发布时间' : '资料更新时间', value + '（UTC+8）');
      }
      facts.hidden = false;
      status.textContent = '';
      loaded = true;
    } catch (_) {
      status.textContent = '暂时无法读取资料总量。';
      retry.hidden = false;
    } finally {
      loading = false;
    }
  }

  for (const trigger of triggers) {
    trigger.addEventListener('click', () => {
      opener = trigger;
      if (!dialog) {
        dialog = createDialog();
        status = dialog.querySelector('[data-status]');
        facts = dialog.querySelector('dl');
        retry = dialog.querySelector('[data-retry]');
        retry.addEventListener('click', load);
      }
      dialog.showModal();
      load();
    });
  }
})();
