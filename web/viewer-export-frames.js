/* Fixed-aspect exports. Work on a separate graph so pagination never edits
 * the viewer's match objects or fits a live canvas to the output size. */
(function (root) {
  'use strict';
  const formats = {
    portrait: {label:'手机竖屏', width:360, height:640, scale:3, columns:2, pad:12, gap:22, row:21, pitch:48, heading:32, footer:30},
    landscape: {label:'手机横屏', width:780, height:360, scale:3, columns:4, pad:15, gap:22, row:23, pitch:54, heading:34, footer:27},
    desktop: {label:'电脑宽屏', width:1280, height:720, scale:2, columns:5, pad:21, gap:34, row:26, pitch:62, heading:54, footer:36},
  };
  const date = value => String(value || '').replace(/(?:^|\D)\d{4}-(\d\d)-(\d\d).*/, '$1.$2');
  const roundName = value => String(value || '').replace(/^本[赛賽]\s*[｜|]\s*/, '');
  function indexLabel(n) {
    let label = '';
    for (; n >= 0; n = Math.floor(n / 26) - 1) label = String.fromCharCode(65 + n % 26) + label;
    return label;
  }

  function graph(tree, model, data) {
    const byId = new Map();
    const stages = tree.rounds.map((r, i) => {
      const stage = {i, round:r, name:roundName(r.round_name), nodes:[]};
      for (const game of r.matches) {
        if (!game?.id || game.reservedSlot || byId.has(game.id)) continue;
        const people = model.participants(game);
        const winner = game.isSeries ? game.winner?.id : model.winnerId(game);
        const node = {game, people, winner, stage, from:[], to:null};
        byId.set(game.id, node);
        for (const leg of game.subgames || []) byId.set(leg.id, node);
        stage.nodes.push(node);
      }
      return stage;
    });
    // Other views omit the table's bye rows. Reuse only the wiki model's
    // bye edges, and only for a complete, known-size opening round.
    let edges = tree.edges;
    const first = tree.rounds[0]?.matches, next = tree.rounds[1]?.matches;
    if (data && first?.length && next?.length && !edges.some(e=>e.kind==='bye')
        && first.length + 2*next.length === Number(data.edition.bracket_size)
        && first.every(m=>model.winnerId(m))) {
      const wiki = model.bracketEdgesForView(data,'wiki',{mainRounds:tree.rounds},edges);
      edges = edges.concat(wiki.filter(e=>e.kind==='bye'));
    }
    // Use only the same confirmed winner paths as the current view. A missing
    // opponent, a bye or a reservation must not create a new inferred game.
    for (const e of edges) {
      if (e.kind === 'bye') {
        const b = byId.get(e.targetId);
        const slot = b?.people.findIndex((_, i) => e.sourceId === 'bye-'+b.game.id+'-'+i);
        if (b?.stage.i !== 1 || slot < 0 || !b.people[slot]?.id || byId.has(e.sourceId)
            || b.from.some(n => n.slot === slot)) continue;
        const bye = {bye:true, game:b.game, stage:stages[0], people:[b.people[slot]], slot,
          from:[], to:b, winner:b.people[slot].id};
        byId.set(e.sourceId,bye);
        stages[0].nodes.push(bye);
        b.from.push(bye);
        continue;
      }
      if (e.kind !== 'winner') continue;
      const a = byId.get(e.sourceId), b = byId.get(e.targetId);
      if (!a?.winner || !b || a.to || b.stage.i <= a.stage.i || b.from.length >= 2) continue;
      const slot = b.people.findIndex(p => p.id === a.winner);
      if (slot < 0 || b.from.some(n => n.slot === slot)) continue;
      a.to = b;
      a.slot = slot;
      b.from.push(a);
    }
    // Keep the feeder order of arrangeArchiveForest for redraws. In a
    // bye bracket the wiki table follows the destination seats throughout.
    const useSeats = stages[0]?.nodes.some(n=>n.bye);
    for (const stage of stages) for (const n of stage.nodes) {
      if (useSeats) n.from.sort((a,b)=>a.slot-b.slot);
      n.from.forEach((a,i)=>{ a.branch = i; });
    }
    for (let i = stages.length - 2; i >= 0; i--) {
      const next = stages[i + 1].nodes;
      const priority = new Map(next.map((node, index) => [node, index]));
      stages[i].nodes.sort((a, b) => (priority.get(a.to) ?? Infinity) - (priority.get(b.to) ?? Infinity)
        || ((a.to && a.to === b.to) ? a.branch - b.branch : 0));
    }
    return stages;
  }

  // Fit the tree separately from the title and footer. Portrait tables use
  // a second line per player to avoid squeezing five rounds into tiny cells.
  function sheetMetrics(format, stages, options) {
    const base = formats[format];
    if (format === 'desktop' || options.paginate) return base;
    const stacked = format === 'portrait' && stages.length >= 3;
    return {...base, whole:true, stacked, footer:21,
      ...(stacked ? {pad:8, gap:14, row:29, pitch:63, heading:37} : {})};
  }

  // Pack complete branches. One slot in a 24-player draw can have zero, one
  // or two feeders. Distances follow required heights, not the round number.
  function layout(stages, format, headerHeight, options) {
    const f = sheetMetrics(format,stages,options), portrait = format === 'portrait', desktop = format === 'desktop';
    const area = f.height - f.footer - headerHeight;
    const pages = [];
    function section(cols) {
      const compact = !portrait && cols.length > 1 && cols[0].nodes.length >= (desktop && cols.length < 5 ? 12 : 6)
        && cols[0].nodes.every(n => n.winner && n.people.filter(p => p.id === n.winner).length === 1 && !n.game.isSeries);
      const roots = [];
      for (const c of cols) {
        for (const n of c.nodes) {
          n.single = compact && c === cols[0];
          n.children = f.whole ? n.from : n.from.filter(a => cols.includes(a.stage) && a.stage.i === c.i - 1);
          const legs = n.game.isSeries ? n.game.subgames?.length || 0 : 0;
          n.hasDate = options.gameDates && !legs && !n.bye && Boolean(n.game.date);
          n.outcomeRows = legs ? Math.ceil(legs / (options.seriesDates ? 4 : 8)) : 0;
          n.award = Boolean(c.final && options.champion && options.champion === n.winner && !n.to && !n.bye);
          n.extra = n.outcomeRows * (options.seriesDates ? 38 : f.row) +
            (n.award ? f.row+6 : 0) + ((options.matchNumber && !n.bye) || n.hasDate ? 15 : 0);
          const pitch = n.single ? (desktop ? 32 : f.whole ? 27 : 29) : f.pitch;
          n.span = Math.max(pitch + n.extra, n.children.reduce((sum, child) => sum + child.span, 0));
          if (!n.to || (!f.whole && (!cols.includes(n.to.stage) || n.to.stage.i !== c.i+1))) roots.push(n);
        }
      }
      return {cols, roots, compact, heading:f.heading + (options.roundNumber ? 14 : 0)};
    }
    function pack(cols, paired = false) {
      if (!cols.length) return;
      const parts = paired ? [section(cols.slice(2)), section(cols.slice(0,2))] : [section(cols)];
      const cost = part => part.heading + part.roots.reduce((sum, n) => sum + n.span, 0);
      if (parts.reduce((sum, p) => sum + cost(p), 0) <= area) {
        pages.push({parts});
      } else if (paired) {
        pack(cols.slice(2)); pack(cols.slice(0,2));
      } else {
        const part = parts[0];
        if (cols.length > 1 && part.roots.some(n => n.span + part.heading > area)) {
          const cut = Math.ceil(cols.length / 2);
          pack(cols.slice(cut)); pack(cols.slice(0,cut));
          return;
        }
        // Keep equal branches together (e.g. two sets of four last-16 games).
        const count = Math.ceil((cost(part)-part.heading) / (area-part.heading));
        const limit = Math.ceil(part.roots.length/count);
        let height = area, group;
        for (const n of part.roots) {
          if (!group || height + n.span > area || group.roots.length >= limit) {
            group = {...part, roots:[]};
            pages.push({parts:[group]});
            height = part.heading;
          }
          group.roots.push(n);
          height += n.span;
        }
      }
    }
    if (f.whole && stages.length) {
      const part = section(stages);
      const height = part.heading + part.roots.reduce((sum,n)=>sum+n.span,0);
      const colWidth = f.stacked ? 104 : 151;
      const width = stages.length*colWidth + (stages.length-1)*f.gap + (part.compact ? 130 : 0);
      const scale = Math.min(1,area/height,(f.width-2*f.pad)/width);
      pages.push({parts:[part],scale});
    }
    let end = f.whole ? 0 : stages.length;
    const capacity = portrait ? 4 : f.columns;
    while (end) {
      const start = end <= capacity ? 0 : end - (desktop ? 4 : 3);
      pack(stages.slice(start,end), portrait && end-start > 2);
      end = start;
    }

    for (const page of pages) {
      const scale = page.scale || 1;
      const width = (f.width-2*f.pad)/scale+2*f.pad;
      let y = headerHeight/scale;
      const free = area/scale - page.parts.reduce((sum, p) => sum + p.heading, 0);
      const total = page.parts.flatMap(p => p.roots).reduce((sum, n) => sum + n.span, 0);
      const ratio = free / (total || 1);
      for (const part of page.parts) {
        part.top = y;
        y += part.heading;
        part.nodes = [];
        const {cols, compact} = part;
        const inset = cols.length === 1 ? Math.max(f.pad,(width - (desktop ? 360 : 236))/2) : f.pad;
        const room = width - inset * 2 - (cols.length - 1) * f.gap;
        const bonus = desktop ? 132 : cols.length >= 4 ? 102 : 62;
        const first = compact ? Math.min(room / cols.length + bonus, room * .59) : room / cols.length;
        const rest = cols.length === 1 ? first : (room - first) / (cols.length - 1);
        part.columns = cols.map((stage, i) => ({
          stage, x:inset + (i ? first + f.gap + (i - 1) * (rest + f.gap) : 0), width:i ? rest : first
        }));
        function place(n, top, height) {
          const col = part.columns.find(c => c.stage === n.stage);
          // Centre the full table when it stands alone. In the tree the row
          // separator is the anchor, so shift it only to fit the details.
          // Later rounds can give the two lines a little more breathing room.
          n.row = f.stacked ? Math.min(37,(height-n.extra-5)/2) : f.row;
          const half = n.single ? n.row/2 : n.row;
          const offset = n.children.length
            ? Math.max(0, n.extra + half + 3 - height / 2) : n.extra / 2;
          Object.assign(n,{part, x:col.x, width:col.width, y:top + height / 2 - offset});
          part.nodes.push(n);
          const weight = n.children.reduce((sum, a) => sum + a.span, 0);
          for (const child of n.children) {
            const span = height * child.span / weight;
            place(child, top, span);
            if (child.single && !child.extra && !n.extra && n.children.length === 2) {
              child.y = n.y + (child.branch - .5) * f.row;
            }
            top += span;
          }
        }
        for (const n of part.roots) {
          place(n, y, n.span * ratio);
          y += n.span * ratio;
        }
      }
    }
    let index = 0;
    for (const stage of stages) for (const n of stage.nodes) {
      if (n.to && !n.to.children.includes(n)) {
        n.label = indexLabel(index++);
        n.part.linked = n.to.part.linked = true;
      }
    }
    return pages;
  }

  function render(context, format, options) {
    const M = root.GoViewerModel, F = root.GoViewerFlags, esc = M.escape;
    const stages = graph(context.exportTree,M,context.scope === 'main' && context.data).filter(stage => stage.nodes.length);
    const f = sheetMetrics(format,stages,options), desktop = format === 'desktop', portrait = format === 'portrait';
    const {width:W, height:H, pad} = f;
    const palette = getComputedStyle(document.body);
    const token = k => palette.getPropertyValue('--' + k).trim();
    const ink = token('text-main'), muted = token('text-secondary'), paper = token('bg-secondary');
    const bg = token('canvas-bg'), rule = token('border-color');
    const line = token('connector'), strong = token('connector-strong'), gold = token('award');
    const rankColor = token('text-muted'), bodyText = token('table-body-text');
    const blackEdge = token('stone-black-stroke'), whiteEdge = token('stone-white-stroke');
    const blackShine = token('gray-9'), whiteShine = token('gray-0');
    const blackFill = token('stone-black-fill'), whiteShade = token('gray-4');
    const font = token('font-ui') || palette.fontFamily;
    const titleFont = getComputedStyle(document.querySelector('.banner h2') || document.body).fontFamily;
    const measure = document.createElement('canvas').getContext('2d');
    const metric = (str, size, bold, face) => {
      measure.font = (bold ? '700 ' : '400 ') + size + 'px ' + face;
      return measure.measureText(str).width;
    };
    const content = document.createElement('template');
    const showRank = options.ranks;
    const champion = context.scope !== 'prelim' && context.data.champion?.id;
    const route = document.body.dataset.championPath !== 'off';
    const badges = document.body.dataset.finalsBadges !== 'off';
    const hot = n => route && champion && n.winner === champion;
    const heading = [context.title, context.prelimGroup].filter(Boolean).join(' · ');
    for (const stage of stages) {
      stage.final = M.isFinalRound(stage.round);
      stage.name = M.roundDisplayName(stage.round,context.data.tournament?.id,context.data.edition.id) || stage.name;
    }
    const results = [['冠军',context.champion],['亚军',context.runner],[context.scoreLabel || '决赛总比分',context.score]]
      .filter(([,v])=>v && v !== '—' && v !== '待定').map(([k,v])=>k+'：'+v).join('　');
    const headHeight = desktop ? (results ? 94 : 78) : f.whole ? 52 : portrait ? 58 : 56;
    const pages = layout(stages, format, headHeight, {...options,champion:badges && champion});
    if (!pages.length) throw new Error('当前赛段没有可导出的对阵。');
    const pageNotes = [...options.notes];
    const numbered = (table, id) => root.GoNumbering?.numberFor(table,id) || '';
    const title = [context.year,context.shortName,context.editionNumber != null ? '第'+context.editionNumber+'届' : '',
      context.prelimGroup || (context.scope === 'prelim' ? '预选赛' : ''), f.label].filter(Boolean).join('_').replace(/[<>:"/\\|?*\x00-\x1f\s]+/g,'_');
    const template = [];
    const add = fragment => template.push(fragment);
    function rect(x,y,w,h,fill,stroke='none',sw=1) {
      add(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
    }
    function path(d,color=rule,sw=1) {
      add(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}"/>`);
    }
    function text(x,y,value,size,maxWidth,bold=false,color=ink,anchor='start',face=font) {
      if (value == null || value === '' || maxWidth <= 0) return;
      const str = String(value), actual = metric(str,size,bold,face);
      const fitted = Math.max(size*.83, Math.min(size, size*maxWidth/Math.max(1,actual)));
      const fit = actual*fitted/size > maxWidth ? ` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"` : '';
      add(`<text x="${x}" y="${y+fitted*.36}" font-family="${esc(face)}" font-size="${fitted}" font-weight="${bold?700:400}" fill="${color}" text-anchor="${anchor}"${fit}>${esc(str)}</text>`);
    }
    const dense = f.whole && pages[0].scale < .87;
    const size = desktop ? 12 : f.stacked ? 16 : dense ? 15 : portrait ? 12.5 : 13;
    const stoneWidth = desktop ? 19 : 15;
    function marker(x,y,key) {
      text(x,y,key,10,11,true,muted,'middle');
    }
    function player(n,p,x,y,w,plaque = false,details = null) {
      if (!p) return;
      const won = !n.bye && p.id && p.id === n.winner;
      const source = !plaque && n.from.find(a => a.label && a.winner === p.id);
      if (source) marker(x-7,y,source.label);
      const end = x+w-4;
      x += desktop ? 7 : 5;
      content.innerHTML = F.html(p,n.game);
      const img = content.content.querySelector('img');
      const flag = root.GO_EXPORT_FLAGS?.[img?.getAttribute('src')];
      const country = img?.alt || content.content.querySelector('.country-label')?.textContent;
      const name = M.participantDisplayName(p) || '待定';
      let rank = '';
      if (showRank && !plaque) {
        content.innerHTML = M.matchRankHtml(n.game,p,'events');
        rank = content.content.textContent;
      }
      // On narrow phone columns the name and stone share the first line.
      // Flag, rank and result use the full width of the line below it.
      if (details) {
        const hasMeta = flag || (country && country !== '—') || rank || details.score;
        const cy = hasMeta ? y-n.row*.2 : y;
        const nameSize = Math.min(size,n.row*.515);
        text(x,cy,name,nameSize,end-x-(details.stone ? 13 : 0),won,won ? ink : bodyText);
        if (details.stone) stone(n.game,p,end-5,cy);
        if (!hasMeta) return;
        y += n.row*.25;
      }
      if (flag && end-x >= 45) {
        const fw = desktop ? 16 : 14, fh = fw*2/3;
        add(`<image x="${x}" y="${y-fh/2}" width="${fw}" height="${fh}" opacity="${n.winner && !won && !n.bye ? .79 : 1}" href="${esc(flag)}"/>`);
        rect(x,y-fh/2,fw,fh,'none',rankColor,.4);
        x += fw + 4;
      } else if (country && country !== '—' && end-x >= 50) {
        const labelWidth = Math.min(27,metric(country,9,false,font));
        text(x,y,country,9,labelWidth,false,muted);
        x += labelWidth+4;
      }
      const total = end-x;
      const rankSize = desktop ? size*.8 : details ? 11 : dense ? 10.5 : 9;
      const rankW = rank ? Math.min(total*.3,metric(rank,rankSize,false,font)+3) : 0;
      if (details) {
        if (rank) text(x,y,rank,rankSize,rankW-3,false,rankColor);
        text(end,y,details.score,Math.min(13,n.row*.39),total-rankW,won,won?ink:muted,'end');
        return;
      }
      const nameW = Math.min(metric(name,size,won,font),total-rankW);
      text(x,y,name,size,nameW,won,won ? ink : bodyText);
      if (rank) text(x+nameW+3,y,rank,rankSize,rankW-3,false,rankColor);
    }
    function stone(m,p,x,y) {
      if (!p?.id || ![m.black_player_id,m.white_player_id].includes(p.id)) return;
      const black = m.black_player_id === p.id;
      add(`<circle cx="${x}" cy="${y}" r="${desktop ? 4 : 3.7}" fill="${black?'url(#black)':'url(#white)'}" stroke="${black ? blackEdge : whiteEdge}" stroke-width=".7"/>`);
    }
    function outcomes(n,top) {
      const {x,width:w} = n, dates = options.seriesDates;
      const cols = dates ? 4 : 8, pitch = dates ? 38 : f.row;
      const step = Math.min(dates ? 44 : 20,(w-10)/Math.min(cols,n.game.subgames.length));
      rect(x,top,w,pitch*n.outcomeRows,paper,rule,.85);
      M.seriesOutcomes(n.game).forEach((o,i) => {
        const cx = x+5+step*(i%cols+.5), cy = top+Math.floor(i/cols)*pitch+(dates ? 11 : pitch/2);
        const won = o.symbol === '○', lost = o.symbol === '×';
        const color = won ? ink : muted;
        if ((!won && !lost) || document.body.dataset.seriesMarkStyle === 'text') {
          text(cx,cy,won ? '胜' : lost ? '负' : o.symbol,size,step-1,false,color,'middle');
        } else {
          path(won ? `M${cx-5} ${cy}l3.5 3.5 7-7` : `M${cx-4.5} ${cy-4.5}l9 9m0 -9l-9 9`,color,1.45);
        }
        if (dates) text(cx,cy+15,date(o.date),10,step-2,false,muted,'middle');
      });
      return top+pitch*n.outcomeRows;
    }
    function card(n) {
      const {x,y,width:w,game:m,people} = n;
      const ht = n.single ? n.row : n.row*2, top = y-ht/2;
      add(`<g class="${n.bye?'bracket-bye':'bracket-game'}">`);
      rect(x,top,w,ht,paper,rule,.85);
      if (n.stage.final) path(`M${x} ${top}h${w}`,gold);
      const series = m.isSeries || m.series_score;
      const result = n.winner ? M.winnerLabel(m) : M.matchResult(m);
      const col = !series && (m.black_player_id || m.white_player_id) ? stoneWidth : 0;
      if (n.single) {
        const first = people.find(p => p.id === n.winner);
        const second = people.find(p => p !== first);
        const middle = desktop ? 63 : w<300 ? 48 : 60, side = (w-middle)/2;
        const right = x+w-side;
        path(`M${right} ${top}v${ht}`,rule,.8);
        if (!n.bye) {
          path(`M${x+side} ${top}v${ht}`,rule,.8);
          player(n,second,right,y,side-col);
          text(x+w/2,y,result,size-1,middle-4,true,ink,'middle');
          if (col) {
            path(`M${x+side-col} ${top}v${ht}M${x+w-col} ${top}v${ht}`,rule,.8);
            stone(m,first,x+side-col/2,y);
            stone(m,second,x+w-col/2,y);
          }
        } else {
          text(right+side/2,y,'轮空',size-1,side-6,false,muted,'middle');
        }
        player(n,first,x,y,side-col);
      } else if (n.bye && f.stacked) {
        player(n,people[0],x,y,w,false,{score:'轮空'});
      } else if (n.bye) {
        player(n,people[0],x,y,w-47);
        path(`M${x+w-47} ${top}v${ht}`,rule,.8);
        text(x+w-23.5,y,'轮空',size-1,43,false,muted,'middle');
      } else {
        const scoreW = series ? (desktop?54:37) : desktop ? 56 : w<150 ? 39 : dense ? 51 : 45;
        const split = x+w-scoreW-col;
        const neutral = !series && !n.winner;
        if (f.stacked) path(`M${x} ${y}h${w}`,rule,.8);
        else {
          path(`M${x} ${y}h${neutral?split-x:w}M${split} ${top}v${ht}`,rule,.8);
          if (neutral && col) path(`M${x+w-col} ${y}h${col}`,rule,.8);
          if (col) path(`M${x+w-col} ${top}v${ht}`,rule,.8);
        }
        people.forEach((p,i) => {
          const rowY = top+(i+.5)*n.row, won = Boolean(p.id && p.id === n.winner);
          let score = won || (!n.winner && !i) ? result : '';
          if (series) {
            const numbers = /^(\d+)\s*[-：:]\s*(\d+)/.exec(m.series_score || '');
            score = m.player_scores?.[i] ?? (numbers && n.winner ? numbers[won?1:2] : (!i?m.series_score:''));
          }
          if (f.stacked) {
            player(n,p,x,rowY,w,false,{score,stone:col});
          } else {
            player(n,p,x,rowY,split-x);
            if (col) stone(m,p,x+w-col/2,rowY);
            text(split+scoreW/2,neutral?y:rowY,score,series?size:size-1,scoreW-4,won,ink,'middle');
          }
        });
      }
      if (n.label) marker(x+w+7,y,n.label);
      let lower = top+ht;
      if (n.outcomeRows) lower = outcomes(n,lower);
      if (n.award) {
        lower += 5;
        rect(x,lower,w,f.row,paper,rule,.85);
        path(`M${x} ${lower}v${f.row}`,gold,1.5);
        player(n,people.find(p=>p.id===n.winner),x,lower+f.row/2,w-43,true);
        text(x+w-7,lower+f.row/2,'冠军',size-1,34,true,gold,'end');
        lower += f.row;
      }
      if (!n.bye && (options.matchNumber || n.hasDate)) {
        const extra = [n.hasDate && date(m.date),options.matchNumber && numbered('matches',m.id)].filter(Boolean);
        text(x+w/2,lower+7,extra.join(' · '),10,w,false,muted,'middle');
      }
      add('</g>');
    }
    function drawPart(part) {
      for (const {stage,x,width} of part.columns) {
        const y = part.top + f.heading*.5;
        text(x+2,y,stage.name,desktop?13:dense?16:12.5,width-4,true);
        if (options.roundNumber) text(x+2,y+f.heading*.43+3,numbered('rounds',stage.round.id),10,width,false,muted);
        path(`M${x} ${part.top+part.heading-(desktop?10:5)}h${width}`,rule,1);
      }
      for (const n of part.nodes) {
        if (!n.children.length) continue;
        const mid = n.x - f.gap/2;
        add('<g class="bracket-feeders">');
        for (const a of n.children) {
          const r = Math.sign(n.y-a.y)*Math.min(Math.abs(n.y-a.y)/2,3);
          const d = `M${a.x+a.width} ${a.y}H${mid-Math.abs(r)}Q${mid} ${a.y} ${mid} ${a.y+r}V${n.y-r}Q${mid} ${n.y} ${mid+Math.abs(r)} ${n.y}`;
          path(d,hot(a)?strong:line,hot(a)?2.3:dense?1.35:1.1);
        }
        const lit = n.children.some(hot);
        path(`M${mid} ${n.y}H${n.x}`,lit?strong:line,lit?2.3:dense?1.35:1.1);
        add('</g>');
      }
      part.nodes.forEach(card);
    }
    // Extra notes get their own sheet rather than displacing the lower games.
    if (options.web) {
      const detail = [context.period,context.rules,!options.omitNote && context.data.edition.notes].filter(Boolean);
      if (detail.length) pageNotes.unshift(...detail);
    }
    const lines = [];
    const noteSize = desktop?17:14;
    for (const value of pageNotes) {
      let row = '';
      for (const ch of value) {
        if (ch === '\n' || metric(row+ch,noteSize,false,font) > W-pad*2) {
          lines.push(row); row = '';
        }
        if (ch !== '\n') row += ch;
      }
      if (row) lines.push(row);
    }
    const perPage = Math.max(1,Math.floor((H-headHeight-f.footer-42)/(noteSize*1.7)));
    while (lines.length) pages.push({noteLines:lines.splice(0,perPage)});
    return pages.map((page,i) => {
      template.length = 0;
      const first = page.parts?.at(-1).cols[0], last = page.parts?.[0].cols.at(-1);
      const partTitle = !first ? '赛事资料' : first===last ? first.name : first.name+' → '+last.name;
      const label = [pages.length > 1 && (i+1)+' / '+pages.length,partTitle].filter(Boolean).join('   ');
      add(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><title>${esc(heading+' · '+label)}</title>`);
      add(`<defs><radialGradient id="black" cx="38%" cy="28%"><stop stop-color="${blackShine}"/><stop offset="1" stop-color="${blackFill}"/></radialGradient><radialGradient id="white" cx="39%" cy="32%" r="72%"><stop stop-color="${whiteShine}"/><stop offset="1" stop-color="${whiteShade}"/></radialGradient></defs>`);
      rect(0,0,W,H,bg);
      rect(0,0,W,headHeight,paper);
      path(`M0 ${headHeight}H${W}`);
      const available = W-pad*2;
      const status = [context.unofficialEdition && '非正式',context.statusText].filter(Boolean).join(' · ');
      const infoSize = desktop ? 11.5 : 10.5;
      const statusW = status ? metric(status,infoSize,false,font)+13 : 0;
      const metaY = headHeight-(desktop?20:15);
      const period = [context.period,!portrait && context.rules].filter(Boolean).join('  ·  ');
      const wide = !desktop && !portrait;
      const titleWidth = wide && results ? available*.56 : available;
      text(pad,desktop?28:17,heading,desktop?20:portrait?14:16,titleWidth,true,ink,'start',titleFont);
      if (results) text(wide?W-pad:pad,wide?17:portrait?metaY:52,results,infoSize,
        wide?available-titleWidth-10:available,false,muted,wide?'end':'start');
      if (status && (!portrait || !results)) {
        rect(pad,metaY-infoSize*.82,statusW,infoSize*1.64,bg,rule,.7);
        text(pad+statusW/2,metaY,status,infoSize,statusW-8,false,muted,'middle');
      }
      const offset = statusW ? statusW+9 : 0;
      if (!portrait || !results) text(pad+offset,metaY,period,infoSize,available-offset,false,muted);
      if (page.parts) {
        const scale = page.scale || 1;
        add(`<g transform="translate(${pad*(1-scale)} 0) scale(${scale})">`);
        page.parts.forEach(drawPart);
        add('</g>');
      }
      else page.noteLines.forEach((row,j) => text(pad,headHeight+25+j*noteSize*1.7,row,noteSize,W-pad*2));
      const bottom = H-f.footer;
      path(`M${pad} ${bottom}H${W-pad}`);
      const mid = bottom+f.footer/2;
      const footer = [pages.length>1 && (i+1)+' / '+pages.length,
        page.parts?.some(p => p.linked) && '相同字母对应晋级签位'].filter(Boolean).join('　');
      text(pad,mid,footer,desktop?12:10.5,W*.55,false,muted);
      const brand = root.GoViewerExportWatermark.BRAND_TEXT;
      const size = desktop?15:11.5;
      const logoX = W-pad-metric(brand,size,true,titleFont)-size*1.6;
      add(`<g class="export-brand-mark" transform="translate(${logoX} ${mid-.72*size}) scale(${size/22})"><path fill="${muted}" d="M11.315 10.908A8.5 8.5 0 1 1 21.092 20.685A9.4 9.4 0 0 0 11.315 10.908Z"/><circle cx="11.7" cy="20.3" r="6.7" fill="none" stroke="${muted}" stroke-width="2.2"/></g>`);
      text(W-pad,mid,brand,size,W*.42,true,muted,'end',titleFont);
      add('</svg>');
      return {width:W,height:H,svg:template.join(''),fontFamilies:[font,titleFont],label,
        filename:title+(pages.length>1?'_'+String(i+1).padStart(2,'0'):'')};
    });
  }

  // A single download also works on browsers which block automatic sequences.
  // Store each already rendered file using the ZIP "store" method, UTF-8 names.
  async function archive(files) {
    const encoder = new TextEncoder(), data = [], directory = [];
    let offset = 0, length = 0;
    const crc = Uint32Array.from({length:256}, (_,i) => {
      for (let bit=0;bit<8;bit++) i = (i>>>1) ^ (i&1 ? 0xedb88320 : 0);
      return i;
    });
    for (const {name,blob} of files) {
      const filename = encoder.encode(name);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let checksum = 0xffffffff;
      for (const b of bytes) checksum = (checksum>>>8) ^ crc[(checksum ^ b)&255];
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0,0x04034b50,true);
      header.setUint16(4,20,true);
      header.setUint16(6,0x800,true);
      header.setUint16(12,33,true);
      header.setUint32(14,~checksum,true);
      header.setUint32(18,bytes.length,true);
      header.setUint32(22,bytes.length,true);
      header.setUint16(26,filename.length,true);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0,0x02014b50,true);
      record.setUint16(4,20,true);
      new Uint8Array(record.buffer,6,26).set(new Uint8Array(header.buffer,4));
      record.setUint32(42,offset,true);
      data.push(header,filename,blob);
      directory.push(record,filename);
      offset += 30 + filename.length + bytes.length;
      length += 46 + filename.length;
    }
    if (offset+length > 0xffffffff || files.length > 65535) throw new Error('文件过大，请分张下载。');
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0,0x06054b50,true);
    end.setUint16(8,files.length,true);
    end.setUint16(10,files.length,true);
    end.setUint32(12,length,true);
    end.setUint32(16,offset,true);
    return new Blob([...data,...directory,end],{type:'application/zip'});
  }
  const api = {formats, sheetMetrics, graph, layout, render, archive};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerExportFrames = api;
})(typeof window === 'undefined' ? globalThis : window);
