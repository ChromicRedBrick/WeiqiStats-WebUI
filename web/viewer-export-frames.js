/* Fixed-aspect exports. Work on a separate graph so layout never edits
 * the viewer's match objects or fits a live canvas to the output size. */
(function (root) {
  'use strict';
  const formats = {
    portrait: {label:'手机竖屏', ratio:[9,16], units:40, scale:3, pad:12, gap:22, row:21, pitch:48, heading:32, footer:21},
    landscape: {label:'手机横屏', ratio:[13,6], units:60, scale:3, pad:15, gap:22, row:23, pitch:54, heading:34, footer:21},
    desktop: {label:'电脑宽屏', ratio:[16,9], units:80, scale:2, pad:21, gap:34, row:26, pitch:62, heading:54, footer:36},
  };
  const date = value => String(value || '').replace(/(?:^|\D)\d{4}-(\d\d)-(\d\d).*/, '$1.$2');
  const roundName = value => String(value || '').replace(/^本[赛賽]\s*[｜|]\s*/, '');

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
  function sheetMetrics(format, stages) {
    const base = formats[format];
    const stacked = format === 'portrait' && stages.length >= 3;
    return stacked ? {...base, stacked, pad:8, gap:14, row:29, pitch:63, heading:37} : base;
  }

  // One continuous tree per export. Measure each branch from its leaves
  // before fitting the whole tree into the space between title and notes.
  function layout(stages, format, headerHeight, options) {
    const f = sheetMetrics(format,stages), desktop = format === 'desktop';
    const compact = format !== 'portrait' && stages.length > 1
      && stages[0].nodes.length >= (desktop && stages.length < 5 ? 12 : 6)
      && stages[0].nodes.every(n => n.winner && n.people.filter(p => p.id === n.winner).length === 1 && !n.game.isSeries);
    const roots = [];
    for (const stage of stages) {
      for (const n of stage.nodes) {
        n.single = compact && stage === stages[0];
        const legs = n.game.isSeries ? n.game.subgames?.length || 0 : 0;
        n.hasDate = options.gameDates && !legs && !n.bye && Boolean(n.game.date);
        n.outcomeRows = legs ? Math.ceil(legs / (options.seriesDates ? 4 : 8)) : 0;
        n.award = Boolean(stage.final && options.champion && options.champion === n.winner && !n.to && !n.bye);
        n.extra = n.outcomeRows * (options.seriesDates ? 38 : f.row) +
          (n.award ? f.row+6 : 0) + ((options.matchNumber && !n.bye) || n.hasDate ? 15 : 0);
        const pitch = n.single ? (desktop ? 32 : 27) : f.pitch;
        n.span = Math.max(pitch+n.extra,n.from.reduce((sum,child)=>sum+child.span,0));
        if (!n.to) roots.push(n);
      }
    }
    const heading = f.heading + (options.roundNumber ? 14 : 0);
    const total = roots.reduce((sum,n)=>sum+n.span,0);
    const count = stages.length;
    const needed = count*(f.stacked ? 104 : 151) + (count-1)*f.gap + (compact ? 130 : 0);
    // Frame sizes are minima. Grow both axes in whole aspect-ratio units
    // to keep names, lines and scores at their natural size when zoomed.
    const [rw,rh] = f.ratio;
    const fixed = headerHeight + heading + f.footer;
    const minUnits = Math.ceil(Math.max(f.units,(needed+2*f.pad)/rw,(fixed+total)/rh));
    const notes = options.wrapNotes?.(minUnits*rw-2*f.pad) || {height:0,lines:[]};
    const units = Math.max(minUnits,Math.ceil((fixed+total+notes.height)/rh));
    const width = units*rw, height = units*rh;
    const top = headerHeight;
    const ratio = (height-fixed-notes.height)/(total || 1);
    const inset = count === 1 ? Math.max(f.pad,(width - (desktop ? 360 : 236))/2) : f.pad;
    const room = width - inset * 2 - (count-1) * f.gap;
    const bonus = desktop ? 132 : count >= 4 ? 102 : 62;
    const first = compact ? Math.min(room/count+bonus,room*.59) : room/count;
    const rest = count === 1 ? first : (room-first)/(count-1);
    const columns = stages.map((stage,i)=>({
      stage, x:inset+(i ? first+f.gap+(i-1)*(rest+f.gap) : 0), width:i ? rest : first
    }));
    const nodes = [];
    function place(n, y, height) {
      const col = columns.find(c=>c.stage===n.stage);
      // Keep the separator on the branch axis, shifting only to fit details.
      n.row = f.stacked ? Math.min(37,(height-n.extra-5)/2) : f.row;
      const half = n.single ? n.row/2 : n.row;
      const offset = n.from.length ? Math.max(0,n.extra+half+3-height/2) : n.extra/2;
      Object.assign(n,{x:col.x,width:col.width,y:y+height/2-offset});
      nodes.push(n);
      const weight = n.from.reduce((sum,a)=>sum+a.span,0);
      for (const child of n.from) {
        const span = height*child.span/weight;
        place(child,y,span);
        if (child.single && !child.extra && !n.extra && n.from.length===2) {
          child.y = n.y+(child.branch-.5)*f.row;
        }
        y += span;
      }
    }
    let y = top+heading;
    for (const n of roots) {
      place(n,y,n.span*ratio);
      y += n.span*ratio;
    }
    return {columns,nodes,top,heading,width,height,notes};
  }

  function fitNotes(notes, width, size, measure) {
    const lines = [];
    for (const value of notes) {
      let row = '';
      for (const ch of value) {
        if (ch === '\n' || measure(row+ch,size)>width) {
          if (row) lines.push(row);
          row = '';
        }
        if (ch !== '\n') row += ch;
      }
      if (row) lines.push(row);
    }
    return {lines,size,height:lines.length ? 10+lines.length*size*1.5 : 0};
  }

  function render(context, format, options) {
    const M = root.GoViewerModel, F = root.GoViewerFlags, esc = M.escape;
    const stages = graph(context.exportTree,M,context.scope === 'main' && context.data).filter(stage => stage.nodes.length);
    const f = sheetMetrics(format,stages), desktop = format === 'desktop', portrait = format === 'portrait';
    const {pad} = f;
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
    if (!stages.length) throw new Error('当前赛段没有可导出的对阵。');
    const headHeight = desktop ? (results ? 94 : 78) : 52;
    const details = [];
    if (options.web) {
      // The other frames already show dates and rules in the title.
      if (portrait && results && context.period) details.push(context.period);
      if (portrait && context.rules) details.push(context.rules);
      if (!options.omitNote && context.data.edition.notes) details.push(context.data.edition.notes);
    }
    const wrapNotes = width=>fitNotes([...details,...options.notes],width,
      desktop ? 12 : 10,(str,size)=>metric(str,size,false,font));
    const tree = layout(stages,format,headHeight,{...options,champion:badges && champion,wrapNotes});
    const {width:W,height:H,notes} = tree;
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
    const dense = !desktop && W > f.units*f.ratio[0];
    const size = desktop ? 12 : f.stacked ? 16 : dense ? 15 : portrait ? 12.5 : 13;
    const stoneWidth = desktop ? 19 : 15;
    function player(n,p,x,y,w,plaque = false,details = null) {
      if (!p) return;
      const won = !n.bye && p.id && p.id === n.winner;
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
    function drawTree(tree) {
      for (const {stage,x,width} of tree.columns) {
        const y = tree.top + f.heading*.5;
        text(x+2,y,stage.name,desktop?13:dense?16:12.5,width-4,true);
        if (options.roundNumber) text(x+2,y+f.heading*.43+3,numbered('rounds',stage.round.id),10,width,false,muted);
        path(`M${x} ${tree.top+tree.heading-(desktop?10:5)}h${width}`,rule,1);
      }
      for (const n of tree.nodes) {
        if (!n.from.length) continue;
        const mid = n.x - f.gap/2;
        add('<g class="bracket-feeders">');
        for (const a of n.from) {
          const r = Math.sign(n.y-a.y)*Math.min(Math.abs(n.y-a.y)/2,3);
          const d = `M${a.x+a.width} ${a.y}H${mid-Math.abs(r)}Q${mid} ${a.y} ${mid} ${a.y+r}V${n.y-r}Q${mid} ${n.y} ${mid+Math.abs(r)} ${n.y}`;
          path(d,hot(a)?strong:line,hot(a)?2.3:dense?1.35:1.1);
        }
        const lit = n.from.some(hot);
        path(`M${mid} ${n.y}H${n.x}`,lit?strong:line,lit?2.3:dense?1.35:1.1);
        add('</g>');
      }
      tree.nodes.forEach(card);
    }
    const first = stages[0], last = stages.at(-1);
    const label = first===last ? first.name : first.name+' → '+last.name;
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
    drawTree(tree);
    const bottom = H-f.footer;
    if (notes.lines.length) {
      const top = bottom-notes.height;
      add('<g class="bracket-notes">');
      path(`M${pad} ${top}H${W-pad}`);
      notes.lines.forEach((row,j)=>text(pad,top+5+(j+.5)*notes.size*1.5,row,notes.size,available,false,muted));
      add('</g>');
    }
    path(`M${pad} ${bottom}H${W-pad}`);
    const mid = bottom+f.footer/2;
    const brand = root.GoViewerExportWatermark.BRAND_TEXT;
    const brandSize = desktop?15:11.5;
    const logoX = W-pad-metric(brand,brandSize,true,titleFont)-brandSize*1.6;
    add(`<g class="export-brand-mark" transform="translate(${logoX} ${mid-.72*brandSize}) scale(${brandSize/22})"><path fill="${muted}" d="M11.315 10.908A8.5 8.5 0 1 1 21.092 20.685A9.4 9.4 0 0 0 11.315 10.908Z"/><circle cx="11.7" cy="20.3" r="6.7" fill="none" stroke="${muted}" stroke-width="2.2"/></g>`);
    text(W-pad,mid,brand,brandSize,W*.42,true,muted,'end',titleFont);
    add('</svg>');
    return {width:W,height:H,svg:template.join(''),fontFamilies:[font,titleFont],filename:title};
  }

  const api = {formats, sheetMetrics, graph, layout, render};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerExportFrames = api;
})(typeof window === 'undefined' ? globalThis : window);
