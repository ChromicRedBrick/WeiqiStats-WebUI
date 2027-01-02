/* Place nodes by confirmed feeder relationships; never infer a result or an edge. */
(function(root) {
  // Reorder a complete, documented two-to-one forest from its last known
  // stage backwards. Redraw events can use the same binary drawing without
  // pretending that the source's match numbers are fixed bracket positions.
  function orderBinaryStages(stages, edges) {
    if (stages.length < 2 || stages.some(stage => !stage.length)) return null;
    const stageOf = new Map(), feeders = new Map(), successor = new Map();
    for (let i = 0; i < stages.length; i++) {
      if (i && stages[i - 1].length !== stages[i].length * 2) return null;
      for (const node of stages[i]) {
        if (!node.id || stageOf.has(node.id)) return null;
        stageOf.set(node.id, i);
      }
    }
    for (const edge of edges) {
      if (!stageOf.has(edge.sourceId) || !stageOf.has(edge.targetId)) continue;
      if (edge.kind && !['winner', 'scheduled'].includes(edge.kind)) return null;
      if (stageOf.get(edge.targetId) !== stageOf.get(edge.sourceId) + 1) return null;
      if (successor.has(edge.sourceId) && successor.get(edge.sourceId) !== edge.targetId) return null;
      successor.set(edge.sourceId, edge.targetId);
      if (!feeders.has(edge.targetId)) feeders.set(edge.targetId, new Set());
      feeders.get(edge.targetId).add(edge.sourceId);
    }
    const ordered = stages.map(stage => stage.slice());
    for (let i = stages.length - 2; i >= 0; i--) {
      if (stages[i].some(node => !successor.has(node.id))) return null;
      const originalOrder = new Map(stages[i].map((node, index) => [node.id, index]));
      const byId = new Map(stages[i].map(node => [node.id, node]));
      const next = [];
      for (const target of ordered[i + 1]) {
        const sourceIds = feeders.get(target.id);
        if (sourceIds?.size !== 2) return null;
        const slots = [target.black_player?.id || target.black_player_id || target.participant_1?.id || target.participant_1_id,
          target.white_player?.id || target.white_player_id || target.participant_2?.id || target.participant_2_id];
        const rank = node => {
          const winner = node.winner?.id || node.winner_id;
          const slot = winner ? slots.indexOf(winner) : -1;
          return slot < 0 ? 2 : slot;
        };
        next.push(...[...sourceIds].map(id => byId.get(id)).sort((a, b) =>
          rank(a) - rank(b) || originalOrder.get(a.id) - originalOrder.get(b.id)));
      }
      ordered[i] = next;
    }
    return ordered;
  }

  // 头衔战常在本赛决赛之后追加 1 对 1 的挑战者决定战或挑战手合：这类单线接力
  // 不改变淘汰树的分叉，先排好前面的二叉树，再把尾部原样接上。
  function splitTitleTail(stages, edges) {
    let tailStart = stages.length;
    while (tailStart > 1) {
      const current = stages[tailStart - 1], prev = stages[tailStart - 2];
      if (current.length !== 1) break;
      const feeders = edges.filter(e => e.targetId === current[0].id);
      if (feeders.length !== 1 || !prev.some(node => node.id === feeders[0].sourceId)) break;
      tailStart -= 1;
    }
    return tailStart;
  }

  // 首轮轮空：R0 的胜者进入 R1，而 R1 的每场由两路 R0 胜者组成，或一路胜者加一名
  // 直接进入 R1 的棋手。通常按 R1 的对阵位置把 R0 排成 0..2n-1 号槽位，再取
  // R1..末轮的二叉树顺序。
  // 20 人本赛这类签表还有第三种情形：R1 只有 4 局，R2 的 8 局里另 4 局双方都轮空。
  // 只有届次资料给出的参赛人数与「首轮局数 + 2×第二轮局数」相符、或明确记录过
  // 轮空时才允许这种整场轮空（allowByeTargets），缺局不会被当成轮空；此时每场
  // R2 至多一路 R1 来源，用紧凑槽位（目标序号）而不是双槽位排布。
  function orderByeHead(stages, edges, options = {}, partial = false) {
    if (!stages[0]?.length) return null;
    if (partial) {
      // Only the two published rounds of a documented first-round bye bracket.
      if (stages.length !== 2 || !options.allowByeTargets ||
          stages[0].length !== stages[1].length) return null;
    } else if (stages.length < 3) return null;
    const suffix = partial ? [stages[1].slice()] : orderBinaryStages(stages.slice(1), edges);
    if (!suffix) return null;

    const r0Ids = new Set();
    for (const node of stages[0]) {
      if (!node.id || r0Ids.has(node.id)) return null;
      r0Ids.add(node.id);
    }
    const r1Ids = new Set(suffix[0].map(node => node.id));
    if (partial && (r1Ids.size !== suffix[0].length ||
        [...r1Ids].some(id => !id || r0Ids.has(id)))) return null;
    const visible = partial ? new Set([...r0Ids, ...r1Ids]) : null;
    const successor = new Map();
    const feeders = new Map();
    for (const edge of edges) {
      if (!r0Ids.has(edge.sourceId) || !r1Ids.has(edge.targetId)) {
        if (visible?.has(edge.sourceId) && visible.has(edge.targetId)) return null;
        continue;
      }
      if (partial && (edge.kind !== 'winner' ||
          successor.has(edge.sourceId) || feeders.has(edge.targetId))) return null;
      if (edge.kind && !['winner', 'scheduled'].includes(edge.kind)) return null;
      if (successor.has(edge.sourceId) && successor.get(edge.sourceId) !== edge.targetId) return null;
      successor.set(edge.sourceId, edge.targetId);
      if (!feeders.has(edge.targetId)) feeders.set(edge.targetId, new Set());
      feeders.get(edge.targetId).add(edge.sourceId);
    }
    if (successor.size !== stages[0].length) return null;
    // 首轮轮空里第二轮每场都至少有一路来自首轮。若第二轮存在整场没有来源的对局，
    // 说明首段只是上游片段，不能当成淘汰树的根层；只有资料确认存在轮空时才例外。
    if (feeders.size !== suffix[0].length && (partial || !options.allowByeTargets)) return null;
    let maxFeeders = 0;
    for (const set of feeders.values()) {
      if (set.size > 2) return null;
      maxFeeders = Math.max(maxFeeders, set.size);
    }
    // 有整场轮空且每场第二轮至多一路首轮来源时，才用紧凑槽位；24/48 人签表
    // 每场都有一路首轮来源，仍按旧的双槽位保留轮空那一行。
    const byeCompact = feeders.size < suffix[0].length && maxFeeders < 2;

    const originalOrder = new Map(stages[0].map((node, index) => [node.id, index]));
    const r0ById = new Map(stages[0].map(node => [node.id, node]));
    const orderedR0 = [];
    const r0Slots = new Map();

    for (let targetIndex = 0; targetIndex < suffix[0].length; targetIndex++) {
      const target = suffix[0][targetIndex];
      const sourceIds = feeders.get(target.id);
      if (!sourceIds || !sourceIds.size) continue;
      const slots = [
        target.black_player?.id || target.black_player_id || target.participant_1?.id || target.participant_1_id,
        target.white_player?.id || target.white_player_id || target.participant_2?.id || target.participant_2_id,
      ];
      const rank = node => {
        const winner = node.winner?.id || node.winner_id;
        const slot = winner ? slots.indexOf(winner) : -1;
        return slot < 0 ? 2 : slot;
      };
      const group = [...sourceIds].map(id => r0ById.get(id)).sort((a, b) =>
        rank(a) - rank(b) || originalOrder.get(a.id) - originalOrder.get(b.id));
      if (partial && (!slots[0] || !slots[1] || slots[0] === slots[1] ||
          rank(group[0]) === 2)) return null;
      orderedR0.push(...group);
      if (group.length === 2) {
        r0Slots.set(group[0].id, targetIndex * 2);
        r0Slots.set(group[1].id, targetIndex * 2 + 1);
      } else {
        const slotRank = rank(group[0]);
        r0Slots.set(group[0].id, byeCompact ? targetIndex : targetIndex * 2 + (slotRank === 1 ? 1 : 0));
      }
    }

    if (orderedR0.length !== stages[0].length) return null;
    return {stages: [orderedR0, ...suffix], hasByeFirstRound: true, r0Slots, byeCompact};
  }

  function orderMultiStageByeHead(stages, edges, options = {}) {
    if (!Array.isArray(stages) || stages.length < 4) return null;
    for (let mergeIdx = 2; mergeIdx <= stages.length - 2; mergeIdx++) {
      let shapeOk = true;
      for (let i = 0; i < mergeIdx; i++) {
        if (!stages[i]?.length) { shapeOk = false; break; }
        const seen = new Set();
        for (const node of stages[i]) {
          if (!node?.id || seen.has(node.id)) { shapeOk = false; break; }
          seen.add(node.id);
        }
        if (!shapeOk) break;
        if (i < mergeIdx - 1 && stages[i].length !== stages[i + 1].length * 2) {
          shapeOk = false; break;
        }
      }
      if (!shapeOk) continue;

      const suffix = orderBinaryStages(stages.slice(mergeIdx), edges);
      if (!suffix) continue;

      const mergePrev = stages[mergeIdx - 1];
      const mergePrevIds = new Set(mergePrev.map(node => node.id));
      const suffixHeadIds = new Set(suffix[0].map(node => node.id));
      const successor = new Map();
      const feeders = new Map();
      let edgeOk = true;
      for (const edge of edges) {
        if (!mergePrevIds.has(edge.sourceId) || !suffixHeadIds.has(edge.targetId)) continue;
        if (edge.kind && !['winner', 'scheduled'].includes(edge.kind)) { edgeOk = false; break; }
        if (successor.has(edge.sourceId) && successor.get(edge.sourceId) !== edge.targetId) { edgeOk = false; break; }
        successor.set(edge.sourceId, edge.targetId);
        if (!feeders.has(edge.targetId)) feeders.set(edge.targetId, new Set());
        feeders.get(edge.targetId).add(edge.sourceId);
      }
      if (!edgeOk || successor.size !== mergePrev.length) continue;
      if (feeders.size !== suffix[0].length && !options.allowByeTargets) continue;
      if ([...feeders.values()].some(set => set.size > 2)) continue;

      const slotsByStage = Array.from({length: mergeIdx}, () => new Map());
      const orderedPrefix = Array.from({length: mergeIdx}, () => []);
      const prevOrigOrder = new Map(mergePrev.map((node, index) => [node.id, index]));
      const prevById = new Map(mergePrev.map(node => [node.id, node]));
      for (let targetIndex = 0; targetIndex < suffix[0].length; targetIndex++) {
        const target = suffix[0][targetIndex];
        const sourceIds = feeders.get(target.id);
        if (!sourceIds || !sourceIds.size) continue;
        const slots = [
          target.black_player?.id || target.black_player_id || target.participant_1?.id || target.participant_1_id,
          target.white_player?.id || target.white_player_id || target.participant_2?.id || target.participant_2_id,
        ];
        const rank = node => {
          const winner = node.winner?.id || node.winner_id;
          const slot = winner ? slots.indexOf(winner) : -1;
          return slot < 0 ? 2 : slot;
        };
        const group = [...sourceIds].map(id => prevById.get(id)).sort((a, b) =>
          rank(a) - rank(b) || prevOrigOrder.get(a.id) - prevOrigOrder.get(b.id));
        orderedPrefix[mergeIdx - 1].push(...group);
        if (group.length === 2) {
          slotsByStage[mergeIdx - 1].set(group[0].id, targetIndex * 2);
          slotsByStage[mergeIdx - 1].set(group[1].id, targetIndex * 2 + 1);
        } else {
          const slotRank = rank(group[0]);
          slotsByStage[mergeIdx - 1].set(group[0].id, targetIndex * 2 + (slotRank === 1 ? 1 : 0));
        }
      }
      if (orderedPrefix[mergeIdx - 1].length !== mergePrev.length) continue;

      let prefixOk = true;
      for (let i = mergeIdx - 2; i >= 0; i--) {
        const curIds = new Set(stages[i].map(node => node.id));
        const nextIds = new Set(orderedPrefix[i + 1].map(node => node.id));
        const stepSucc = new Map();
        const stepFeed = new Map();
        for (const edge of edges) {
          if (!curIds.has(edge.sourceId) || !nextIds.has(edge.targetId)) continue;
          if (edge.kind && !['winner', 'scheduled'].includes(edge.kind)) { prefixOk = false; break; }
          if (stepSucc.has(edge.sourceId) && stepSucc.get(edge.sourceId) !== edge.targetId) { prefixOk = false; break; }
          stepSucc.set(edge.sourceId, edge.targetId);
          if (!stepFeed.has(edge.targetId)) stepFeed.set(edge.targetId, new Set());
          stepFeed.get(edge.targetId).add(edge.sourceId);
        }
        if (!prefixOk || stepSucc.size !== stages[i].length) { prefixOk = false; break; }
        const curOrigOrder = new Map(stages[i].map((node, index) => [node.id, index]));
        const curById = new Map(stages[i].map(node => [node.id, node]));
        for (const target of orderedPrefix[i + 1]) {
          const sourceIds = stepFeed.get(target.id);
          if (!sourceIds || sourceIds.size !== 2) { prefixOk = false; break; }
          const parentSlot = slotsByStage[i + 1].get(target.id) ?? 0;
          const slots = [
            target.black_player?.id || target.black_player_id || target.participant_1?.id || target.participant_1_id,
            target.white_player?.id || target.white_player_id || target.participant_2?.id || target.participant_2_id,
          ];
          const rank = node => {
            const winner = node.winner?.id || node.winner_id;
            const slot = winner ? slots.indexOf(winner) : -1;
            return slot < 0 ? 2 : slot;
          };
          const pair = [...sourceIds].map(id => curById.get(id)).sort((a, b) =>
            rank(a) - rank(b) || curOrigOrder.get(a.id) - curOrigOrder.get(b.id));
          orderedPrefix[i].push(pair[0], pair[1]);
          slotsByStage[i].set(pair[0].id, parentSlot * 2);
          slotsByStage[i].set(pair[1].id, parentSlot * 2 + 1);
        }
        if (!prefixOk) break;
      }
      if (!prefixOk) continue;

      return {
        stages: [...orderedPrefix, ...suffix],
        hasByeFirstRound: false,
        r0Slots: null,
        byeCompact: false,
        mergeIdx,
        stageSlots: slotsByStage,
      };
    }
    return null;
  }

  function orderCrossRelayStages(stages, edges) {
    if (!Array.isArray(stages) || stages.length < 3) return null;
    for (let relayIdx = 1; relayIdx < stages.length - 1; relayIdx++) {
      if (stages[relayIdx]?.length !== 2 || stages[relayIdx + 1]?.length !== 2) continue;
      const srcIds = new Set(stages[relayIdx].map(node => node.id));
      const tgtIds = new Set(stages[relayIdx + 1].map(node => node.id));
      if (srcIds.size !== 2 || tgtIds.size !== 2 || srcIds.has(undefined) || tgtIds.has(undefined)) continue;

      const relayEdges = edges.filter(edge => srcIds.has(edge.sourceId) && tgtIds.has(edge.targetId));
      if (relayEdges.length !== 4) continue;
      const winBySrc = new Map();
      const loseBySrc = new Map();
      const winCountByTgt = new Map();
      const loseCountByTgt = new Map();
      let validRelay = true;
      for (const edge of relayEdges) {
        if (edge.kind === 'winner') {
          if (winBySrc.has(edge.sourceId)) { validRelay = false; break; }
          winBySrc.set(edge.sourceId, edge.targetId);
          winCountByTgt.set(edge.targetId, (winCountByTgt.get(edge.targetId) || 0) + 1);
        } else if (edge.kind === 'loser') {
          if (loseBySrc.has(edge.sourceId)) { validRelay = false; break; }
          loseBySrc.set(edge.sourceId, edge.targetId);
          loseCountByTgt.set(edge.targetId, (loseCountByTgt.get(edge.targetId) || 0) + 1);
        } else {
          validRelay = false; break;
        }
      }
      if (!validRelay || winBySrc.size !== 2 || loseBySrc.size !== 2) continue;
      if ([...srcIds].some(id => winBySrc.get(id) === loseBySrc.get(id))) continue;
      if ([...tgtIds].some(id => winCountByTgt.get(id) !== 1 || loseCountByTgt.get(id) !== 1)) continue;

      const prefix = stages.slice(0, relayIdx + 1);
      const prefixIds = new Set(prefix.flat().map(node => node.id));
      const prefixEdges = edges.filter(edge => prefixIds.has(edge.sourceId) && prefixIds.has(edge.targetId));
      let orderedPrefix = orderBinaryStages(prefix, prefixEdges);
      if (!orderedPrefix) continue;

      const suffix = stages.slice(relayIdx + 1);
      const suffixIds = new Set(suffix.flat().map(node => node.id));
      const suffixEdges = edges.filter(edge => suffixIds.has(edge.sourceId) && suffixIds.has(edge.targetId));
      const orderedSuffix = suffix.length === 1 ? [suffix[0].slice()] : orderBinaryStages(suffix, suffixEdges);
      if (!orderedSuffix) continue;

      if (winBySrc.get(orderedPrefix[relayIdx][0].id) !== orderedSuffix[0][0].id) {
        orderedPrefix = orderedPrefix.map(stage => [...stage.slice(stage.length / 2), ...stage.slice(0, stage.length / 2)]);
      }

      return {
        stages: [...orderedPrefix, ...orderedSuffix],
        hasByeFirstRound: false,
        r0Slots: null,
        byeCompact: false,
        crossRelayIndex: relayIdx,
      };
    }
    return null;
  }

  // A documented field can seed entrants in more than one round. Accept this
  // only for a complete single-final tree: every real match feeds the next
  // stage via its stored winner/target, and every unfilled feeder is a unique
  // named entrant, not a missing match or a placeholder.
  function orderDeclaredSeededStages(stages, edges, entrantCount) {
    if (stages.length < 3 || stages.length > 12 ||
        stages.some(s => !s.length) || stages.at(-1).length !== 1 ||
        !Number.isInteger(entrantCount) || entrantCount !== stages.flat().length + 1) return null;
    const nodes = new Map(), stageOf = new Map(), feeder = new Map(), outgoing = new Set();
    const players = n => [n.black_player?.id || n.black_player_id || n.participant_1?.id || n.participant_1_id,
      n.white_player?.id || n.white_player_id || n.participant_2?.id || n.participant_2_id];
    const winner = n => n.winner?.id || n.winner_id;
    for (let i = 0; i < stages.length; i++) {
      for (const n of stages[i]) {
        const [p1, p2] = players(n);
        if (!n.id || nodes.has(n.id) || !p1 || !p2 || p1 === p2 || ![p1,p2].includes(winner(n))) return null;
        nodes.set(n.id, n);
        stageOf.set(n.id, i);
        feeder.set(n.id, [null, null]);
      }
    }
    for (const edge of edges) {
      const source = nodes.get(edge.sourceId), target = nodes.get(edge.targetId);
      if (!source && !target) continue;
      if (!source || !target || edge.kind !== 'winner' || outgoing.has(source.id) ||
          source.next_match_id !== target.id || stageOf.get(target.id) !== stageOf.get(source.id) + 1) return null;
      const slot = players(target).indexOf(winner(source));
      const slots = feeder.get(target.id);
      if (slot < 0 || slots[slot]) return null;
      slots[slot] = source;
      outgoing.add(source.id);
    }
    if (outgoing.size !== nodes.size - 1) return null;
    const entrantIds = new Set();
    const mergeIdx = stages.length - 1;
    const ordered = stages.map(() => []);
    const stageSlots = stages.slice(0,-1).map(() => new Map());
    const put = (n, i, index) => {
      ordered[i].push(n);
      if (i < mergeIdx) stageSlots[i].set(n.id, index);
      const slots = feeder.get(n.id);
      return players(n).every((p, s) => {
        if (slots[s]) return put(slots[s], i - 1, index * 2 + s);
        if (entrantIds.has(p)) return false;
        entrantIds.add(p);
        return true;
      });
    };
    ordered[mergeIdx] = [];
    if (!put(stages[mergeIdx][0], mergeIdx, 0) || entrantIds.size !== entrantCount ||
        ordered.some((s,i) => s.length !== stages[i].length)) return null;
    return {stages: ordered, hasByeFirstRound: false, r0Slots: null, byeCompact: false, mergeIdx, stageSlots};
  }

  // Order a confirmed single-elimination knockout bracket. Full 2-to-1 trees
  // use orderBinaryStages directly; brackets whose only non-2-to-1 step is a
  // bye-populated opening round still order R1..Final as a binary tree and
  // place R0 matches by their target order and target player slots. A 1-to-1
  // title tail (挑战者决定战 → 挑战手合) may follow either shape.
  function orderKnockoutStages(stages, edges, options = {}) {
    // The model has already verified all original indexed positions, actual
    // winners, target seats and empty intermediate ancestors. Reuse the
    // existing sparse multi-stage bye placement rather than compacting away
    // the original draw slots or adding synthetic matches.
    if (options.indexedPrelimBye || options.indexedDraw) {
      const stageSlots = stages.slice(0, -1).map(stage =>
        new Map(stage.map(node => [node.id, node.draw_order - 1])));
      const ordered = stages.map(stage => stage.slice().sort((a,b) => a.draw_order - b.draw_order));
      if (options.indexedPrelimBye && stages.length === 2 && ordered[1].length === 1) {
        const slots = stageSlots[0], target = ordered[1][0];
        if (!slots.size || target.draw_order !== 1 || slots.size !== ordered[0].length
            || new Set(slots.values()).size !== slots.size
            || [...slots.values()].some(pos => pos !== 0 && pos !== 1)
            || edges.length !== slots.size || new Set(edges.map(e=>e.sourceId)).size !== slots.size
            || edges.some(e => !slots.has(e.sourceId) || e.targetId !== target.id || e.kind !== 'winner')) return null;
        return {stages: ordered, hasByeFirstRound: true, r0Slots: slots, byeCompact: false};
      }
      if (stages.length >= 3 && ordered.at(-1).length === 1
          && stageSlots.every((slots,i) => slots.size === stages[i].length
            && [...slots.values()].every(pos => Number.isInteger(pos) && pos >= 0
              && pos < 2 ** (stages.length-i-1)))) {
        return {stages: ordered, hasByeFirstRound: false, r0Slots: null, byeCompact: false,
          mergeIdx: stages.length - 1, stageSlots};
      }
      return null;
    }
    const full = orderBinaryStages(stages, edges);
    if (full) return {stages: full, hasByeFirstRound: false, r0Slots: null, byeCompact: false};
    // Some early title archives preserve only a group winners' play-off and
    // the challenge series. Show that sourced tail without inventing groups.
    if (stages.length === 2 && stages[0]?.length === 1 && stages[1]?.length === 1) {
      const q = stages[0][0], f = stages[1][0], firstGame = f.subgames?.[0];
      const slots = ['black','white','participant_1','participant_2'];
      const winner = q.winner?.id || q.winner_id;
      const slot = q.next_slot;
      const key = slot === 'black' || slot === 'white' ? slot+'_player' : slot;
      const incoming = edges.filter(e => e.targetId === f.id);
      if (q.visualTitleQualifier && f.isFinalSeries && f.id && q.id && q.id !== f.id
          && firstGame?.id === f.id && q.next_match_id === f.id && slots.includes(slot)
          && winner && (firstGame[key]?.id || firstGame[key+'_id']) === winner
          && /^\d{4}-\d{2}-\d{2}$/.test(q.date || '') && /^\d{4}-\d{2}-\d{2}$/.test(firstGame.date || '')
          && q.date < firstGame.date && incoming.length === 1 && incoming[0].kind === 'winner'
          && incoming[0].sourceId === q.id) {
        return {stages: stages.map(stage => stage.slice()), hasByeFirstRound: false, r0Slots: null, byeCompact: false};
      }
    }
    if (stages.length === 2 && stages[1].length > 1) {
      const partialByeHead = orderByeHead(stages, edges, options, true);
      if (partialByeHead) return partialByeHead;
    }
    const tailStart = splitTitleTail(stages, edges);
    const hasTail = tailStart < stages.length;
    const head = hasTail ? stages.slice(0, tailStart) : stages;
    const tail = hasTail ? stages.slice(tailStart).map(stage => stage.slice()) : [];
    if (hasTail) {
      const headTree = orderBinaryStages(head, edges);
      if (headTree) return {stages: [...headTree, ...tail], hasByeFirstRound: false, r0Slots: null, byeCompact: false};
    }
    const byeHead = orderByeHead(head, edges, options);
    if (byeHead) return {stages: [...byeHead.stages, ...tail], hasByeFirstRound: true,
      r0Slots: byeHead.r0Slots, byeCompact: byeHead.byeCompact};
    const multiBye = orderMultiStageByeHead(head, edges, options);
    if (multiBye) return {...multiBye, stages: [...multiBye.stages, ...tail]};
    const crossRelay = orderCrossRelayStages(head, edges);
    if (!crossRelay) {
      const headIds = new Set(head.flat().map(node => node.id));
      const tailIds = new Set(tail.flat().map(node => node.id));
      // The defending titleholder is not part of the challenger-field count.
      // Pass only the documented challenge advancement out of the seeded tree.
      const cross = edges.filter(e => (headIds.has(e.sourceId) && tailIds.has(e.targetId))
        || (tailIds.has(e.sourceId) && headIds.has(e.targetId)));
      const qualifier = head.at(-1)?.[0], title = tail[0]?.[0];
      const winner = qualifier?.winner?.id || qualifier?.winner_id;
      const titlePlayers = [title?.black_player?.id || title?.black_player_id || title?.participant_1?.id || title?.participant_1_id,
        title?.white_player?.id || title?.white_player_id || title?.participant_2?.id || title?.participant_2_id];
      if (!hasTail || (head.at(-1)?.length === 1 && cross.length === 1 && cross[0].kind === 'winner'
          && cross[0].sourceId === qualifier.id && cross[0].targetId === title?.id
          && qualifier.next_match_id === title.id && winner && titlePlayers.includes(winner))) {
        const seeded = orderDeclaredSeededStages(head, edges.filter(e =>
          !tailIds.has(e.sourceId) && !tailIds.has(e.targetId)), options.entrantCount);
        if (seeded) return {...seeded, stages: [...seeded.stages, ...tail]};
      }
    }
    if (crossRelay) return {...crossRelay, stages: [...crossRelay.stages, ...tail]};
    return null;
  }

  // 轮空槽位只占用实际对局的位置；尾部 1 对 1 接力沿前驱轴线延长，不新增分叉。
  function appendRelayStages(stages, placements, extent, posKey, fallbackCenter) {
    for (let i = placements.length; i < stages.length; i++) {
      const prev = placements[i - 1];
      const oneToOne = stages[i].length === prev.length;
      placements.push(stages[i].map((node, j) => {
        // 单线接力沿用前驱轴线，双路晋级位于两路中间。
        const left = prev[2 * j], right = prev[2 * j + 1];
        const center = oneToOne ? prev[j].center
          : right ? (left.center + right.center) / 2
          : left ? left.center : fallbackCenter(j);
        return {...node, [posKey]: center - nodeAnchor(node, extent(node)), center};
      }));
    }
  }

  function finishRelayLayout(placements, extent, posKey, sizeKey) {
    let minPos = 0;
    for (const stage of placements) {
      for (const node of stage) minPos = Math.min(minPos, node[posKey]);
    }
    let total = 0;
    for (const stage of placements) {
      for (const node of stage) {
        if (minPos < 0) {
          node[posKey] -= minPos;
          node.center -= minPos;
        }
        total = Math.max(total, node[posKey] + extent(node));
      }
    }
    return {stages: placements, [sizeKey]: Math.ceil(total)};
  }

  function arrangeBinaryWithByes(stages, r0Slots, gap = 28, axis = 'vertical') {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const extent = n => n[sizeKey] ?? n.height ?? n.width ?? 0;
    const baseSizes = [...stages[0], ...(stages[1] || [])].map(n => 2 * Math.max(nodeAnchor(n, extent(n)), extent(n) - nodeAnchor(n, extent(n))));
    const slotExtent = baseSizes.length ? Math.max(...baseSizes) : 0;
    const pitch = slotExtent + gap;
    const placements = [];

    placements.push(stages[0].map(node => {
      const slot = r0Slots.get(node.id) ?? 0;
      const e = extent(node);
      const center = slot * pitch + slotExtent / 2;
      return {...node, [posKey]: center - nodeAnchor(node, e), center};
    }));

    if (stages.length > 1) placements.push(stages[1].map((node, j) => {
      const e = extent(node);
      const center = (2 * j + 0.5) * pitch + slotExtent / 2;
      return {...node, [posKey]: center - nodeAnchor(node, e), center};
    }));

    appendRelayStages(stages, placements, extent, posKey, j => (2 * j + 0.5) * pitch + slotExtent / 2);
    return finishRelayLayout(placements, extent, posKey, sizeKey);
  }

  function arrangeMultiStageBye(stages, stageSlots, mergeIdx, gap = 28, axis = 'vertical') {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const extent = n => n[sizeKey] ?? n.height ?? n.width ?? 0;
    const baseSizes = (stages[0] || []).map(n => 2 * Math.max(nodeAnchor(n, extent(n)), extent(n) - nodeAnchor(n, extent(n))));
    const slotExtent = baseSizes.length ? Math.max(...baseSizes) : 0;
    const pitch = slotExtent + gap;
    const placements = [];

    for (let i = 0; i < mergeIdx; i++) {
      const span = 1 << i;
      const slotMap = stageSlots[i] || new Map();
      placements.push((stages[i] || []).map(node => {
        const s = slotMap.get(node.id) ?? 0;
        const e = extent(node);
        const center = (s * span + (span - 1) / 2) * pitch + slotExtent / 2;
        return {...node, [posKey]: center - nodeAnchor(node, e), center};
      }));
    }

    const mergeSpan = 1 << mergeIdx;
    placements.push((stages[mergeIdx] || []).map((node, j) => {
      const e = extent(node);
      const center = (j * mergeSpan + (mergeSpan - 1) / 2) * pitch + slotExtent / 2;
      return {...node, [posKey]: center - nodeAnchor(node, e), center};
    }));

    appendRelayStages(stages, placements, extent, posKey, j => (2 * j + 0.5) * pitch + slotExtent / 2);
    return finishRelayLayout(placements, extent, posKey, sizeKey);
  }

  function arrangeCrossRelay(stages, _crossRelayIndex, gap = 28, axis = 'vertical') {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const extent = n => n[sizeKey] ?? n.height ?? n.width ?? 0;
    const baseSizes = (stages[0] || []).map(n => 2 * Math.max(nodeAnchor(n, extent(n)), extent(n) - nodeAnchor(n, extent(n))));
    const slotExtent = baseSizes.length ? Math.max(...baseSizes) : 0;
    const pitch = slotExtent + gap;
    const placements = [];

    placements.push((stages[0] || []).map((node, j) => {
      const e = extent(node);
      const center = j * pitch + slotExtent / 2;
      return {...node, [posKey]: center - nodeAnchor(node, e), center};
    }));

    appendRelayStages(stages, placements, extent, posKey, j => j * pitch + slotExtent / 2);
    return finishRelayLayout(placements, extent, posKey, sizeKey);
  }

  // 首轮每场只送一名棋手进入第二轮、且第二轮有些对局双方都轮空时（20 人本赛），
  // 轮空位不占独立槽位：把首轮对局与它晋级的第二轮对局放在同一条轴线上，
  // 连线是一条直短线，整个签表仍保持第二轮 8 局的紧凑高度。
  function arrangeByeHeadCompact(stages, r0Slots, gap = 28, axis = 'vertical') {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const extent = n => n[sizeKey] ?? n.height ?? n.width ?? 0;
    const base = stages[1] || [];
    const slotExtent = Math.max(0, ...[...stages[0], ...base].map(n => 2 * Math.max(nodeAnchor(n, extent(n)), extent(n) - nodeAnchor(n, extent(n)))));
    const pitch = slotExtent + gap;
    const placements = [];

    placements.push(stages[0].map(node => {
      const e = extent(node);
      const center = (r0Slots.get(node.id) ?? 0) * pitch + slotExtent / 2;
      return {...node, [posKey]: center - nodeAnchor(node, e), center};
    }));

    placements.push(base.map((node, j) => {
      const e = extent(node);
      const center = j * pitch + slotExtent / 2;
      return {...node, [posKey]: center - nodeAnchor(node, e), center};
    }));

    appendRelayStages(stages, placements, extent, posKey, j => (2 * j + 0.5) * pitch + slotExtent / 2);
    return finishRelayLayout(placements, extent, posKey, sizeKey);
  }

  // The horizontal connector meets the actual line between the two player
  // rows, not the midpoint of headers, dates, series controls or full cards.
  // Keep the physical box edges for vertical connectors and collision checks.
  function roundedOrthogonalPath(rawPoints, radius = 4) {
    const points = [];
    for (const pt of rawPoints) {
      if (!points.length || Math.hypot(pt[0] - points[points.length - 1][0], pt[1] - points[points.length - 1][1]) >= 0.5) {
        points.push(pt);
      }
    }
    const simplified = [];
    for (const pt of points) {
      while (simplified.length >= 2) {
        const a = simplified[simplified.length - 2], b = simplified[simplified.length - 1];
        const sameX = Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - pt[0]) < 0.5;
        const sameY = Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - pt[1]) < 0.5;
        if (sameX || sameY) simplified.pop();
        else break;
      }
      simplified.push(pt);
    }
    if (simplified.length < 2) return '';
    if (simplified.length === 2 || radius <= 0) {
      return simplified.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ');
    }
    const parts = [`M ${simplified[0][0]} ${simplified[0][1]}`];
    for (let i = 1; i < simplified.length - 1; i++) {
      const prev = simplified[i - 1], curr = simplified[i], next = simplified[i + 1];
      const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
      const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
      const len1 = Math.hypot(dx1, dy1), len2 = Math.hypot(dx2, dy2);
      if (len1 < 8 || len2 < 8) {
        parts.push(`L ${curr[0]} ${curr[1]}`);
        continue;
      }
      const r = Math.min(radius, len1 / 2, len2 / 2);
      const xBefore = curr[0] - (dx1 / len1) * r;
      const yBefore = curr[1] - (dy1 / len1) * r;
      const xAfter = curr[0] + (dx2 / len2) * r;
      const yAfter = curr[1] + (dy2 / len2) * r;
      parts.push(`L ${xBefore} ${yBefore} Q ${curr[0]} ${curr[1]} ${xAfter} ${yAfter}`);
    }
    const last = simplified[simplified.length - 1];
    parts.push(`L ${last[0]} ${last[1]}`);
    return parts.join(' ');
  }
  function connectorAnchor(el) {
    if (el.matches('.series-node, .finals-container') && el.firstElementChild)
      return connectorAnchor(el.firstElementChild);
    const r = el.getBoundingClientRect();
    const rows = el.querySelectorAll('.wiki-player-row, .player-row, .gsl-player-row, .asian-games-side');
    const cy = rows.length === 2
      ? (rows[0].getBoundingClientRect().bottom + rows[1].getBoundingClientRect().top) / 2
      : (r.top + r.bottom) / 2;
    return {left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height,
      cx:(r.left + r.right) / 2, cy};
  }
  const nodeAnchor = (node, extent) => node.anchorOffset ?? extent / 2;

  function indexEdges(edges, key) {
    const index = new Map();
    for (const edge of edges) {
      const id = edge[key];
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(edge);
    }
    return index;
  }

  // `bandOf` keeps independent groups of one stage inside separate bands; the
  // order inside a band still follows the recorded feeders.
  function arrangeAxis(stages, edges, gap = 28, preserveOrder = false, axis = 'vertical', bandOf = null) {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const band = node => (bandOf ? bandOf.get(node.id) ?? Number.MAX_SAFE_INTEGER : 0);
    const placements = [], known = new Map();
    const incoming = indexEdges(edges, 'targetId');
    stages.forEach((nodes, stageIndex) => {
      let fallback = 0;
      const planned = nodes.map((node, order) => {
        const extent = node[sizeKey] ?? node.height ?? node.width ?? 0;
        let feederTotal = 0, feederCount = 0;
        for (const edge of incoming.get(node.id) || []) {
          const source = known.get(edge.sourceId);
          if (source) {
            feederTotal += source.center;
            feederCount++;
          }
        }
        const center = stageIndex && feederCount ? feederTotal / feederCount : fallback + nodeAnchor(node, extent);
        fallback += extent + gap;
        return {...node, _extent: extent, order, ideal: center};
      });
      if (!preserveOrder) planned.sort((a, b) => band(a) - band(b) || a.ideal - b.ideal || a.order - b.order);
      let end = -Infinity;
      const placed = planned.map(node => {
        const pos = preserveOrder
          ? (end === -Infinity ? 0 : end + gap)
          : Math.max(node.ideal - nodeAnchor(node, node._extent), end + gap);
        end = pos + node._extent;
        return {...node, [posKey]: pos, center: pos + nodeAnchor(node, node._extent)};
      });
      const correction = placed.length ? placed.reduce((sum, p) => sum + p.ideal - p.center, 0) / placed.length : 0;
      for (const p of placed) { p[posKey] += correction; p.center += correction; known.set(p.id, p); }
      placements.push(placed);
    });
    const all = placements.flat();
    const shift = Math.max(0, -Math.min(0, ...all.map(p => p[posKey])));
    for (const p of all) { p[posKey] += shift; p.center += shift; }
    const total = Math.ceil(Math.max(0, ...all.map(p => p[posKey] + p._extent)));
    return axis === 'horizontal' ? {stages: placements, width: total} : {stages: placements, height: total};
  }
  // Lay out an incomplete advancement forest by its verified links. Each
  // independent leaf owns a lane, including when a link skips a stage.
  function arrangeArchiveForest(stages, edges, gap = 28, axis = 'vertical') {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const nodes = new Map(), stageOf = new Map(), feeders = new Map(), outgoing = new Set();
    const linkedStages = new Set();
    stages.forEach((stage, index) => stage.forEach(node => {
      nodes.set(node.id, node); stageOf.set(node.id, index); feeders.set(node.id, []);
    }));
    for (const edge of edges) {
      if (!nodes.has(edge.sourceId) || !nodes.has(edge.targetId) ||
          stageOf.get(edge.sourceId) >= stageOf.get(edge.targetId) || outgoing.has(edge.sourceId)) continue;
      outgoing.add(edge.sourceId);
      feeders.get(edge.targetId).push(edge.sourceId);
      for (let i = stageOf.get(edge.sourceId); i <= stageOf.get(edge.targetId); i++) linkedStages.add(i);
    }
    const all = [...nodes.values()];
    const before = Math.max(0, ...all.map(n => n.anchorOffset ?? n[sizeKey] / 2));
    const after = Math.max(0, ...all.map(n => n[sizeKey] - (n.anchorOffset ?? n[sizeKey] / 2)));
    const pitch = before + after + gap;
    let lane = 0;
    const centers = new Map();
    function visit(id) {
      const children = feeders.get(id);
      const center = children.length
        ? children.map(visit).reduce((a, b) => a + b, 0) / children.length
        : before + lane++ * pitch;
      centers.set(id, center);
      return center;
    }
    for (const node of all) {
      if (linkedStages.has(stageOf.get(node.id)) && !outgoing.has(node.id)) visit(node.id);
    }
    // A wholly unconnected stage (e.g. published future seeds awaiting their
    // choices) does not need separate forest lanes. Pack each such stage
    // independently; stages crossed by a verified edge keep the original lanes.
    stages.forEach((stage, index) => {
      if (!linkedStages.has(index)) stage.forEach((node, i) => centers.set(node.id, before + i * pitch));
    });
    const placed = stages.map(stage => stage.map(node => {
      const center = centers.get(node.id);
      return {...node, center, [posKey]: center - (node.anchorOffset ?? node[sizeKey] / 2)};
    }));
    const total = Math.ceil(Math.max(0, ...placed.flat().map(n => n[posKey] + n[sizeKey])) + 8);
    return axis === 'horizontal' ? {stages: placed, width: total} : {stages: placed, height: total};
  }
  function arrange(stages, edges, gap = 28, preserveOrder = false) {
    return arrangeAxis(stages, edges, gap, preserveOrder, 'vertical');
  }
  // Parallel groups are drawn as one ladder each: within a stage every group
  // keeps its own band and its winner/loser/final order, and each game is then
  // placed beside the feeders it is recorded against.
  function arrangeGroupBlocks(stages, lanes, edges, gap, axis, blocks) {
    const bandOf = new Map();
    blocks.forEach(map => { for (const [id, band] of Object.entries(map || {})) bandOf.set(id, band); });
    const laneRank = (id, index) => {
      const lane = lanes[index] && lanes[index][id];
      return lane === 'winner' ? 0 : lane === 'loser' ? 1 : 2;
    };
    const ordered = stages.map((nodes, index) => nodes
      .map((node, order) => ({node, order}))
      .sort((a, b) => (bandOf.get(a.node.id) ?? Number.MAX_SAFE_INTEGER) - (bandOf.get(b.node.id) ?? Number.MAX_SAFE_INTEGER)
        || laneRank(a.node.id, index) - laneRank(b.node.id, index) || a.order - b.order)
      .map(item => item.node));
    return arrangeAxis(ordered, edges, gap, false, axis, bandOf);
  }
  // Keep the winner and loser brackets in separate lanes while placing each
  // game near its recorded feeders. This only changes presentation order.
  // When the draw is a set of parallel groups (`blocks`), each group keeps its
  // own band: the games are ordered by group and lane, then placed beside the
  // feeders they are recorded against, so a group reads as one small ladder.
  function arrangeDoubleElimination(stages, lanes, edges, gap = 28, axis = 'vertical', blocks = null) {
    if (blocks) return arrangeGroupBlocks(stages, lanes, edges, gap, axis, blocks);
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    const extent = n => n[sizeKey] || 0;
    const laneOf = (node, i) => typeof lanes[i] === 'string' ? lanes[i] : lanes[i][node.id] || 'final';
    // Both lanes are ordinary advancement forests. A first loss connects them,
    // but must never pull a winner's next opponent into the other lane.
    const success = edges.filter(e => e.kind !== 'loser');
    const incoming = indexEdges(edges, 'targetId');
    const placements = stages.map(() => []), known = new Map();
    const put = (node, i, lane, pos) => {
      const placed = {...node, lane, [posKey]:pos, center:pos + nodeAnchor(node, extent(node))};
      known.set(node.id, placed);
      placements[i].push(placed);
    };
    let end = 0;
    for (const lane of ['winner','loser']) {
      const rows = stages.map((nodes,i) => nodes.filter(n => laneOf(n,i) === lane));
      const offset = lane === 'winner' ? 0 : end + Math.max(gap * 2.4, axis === 'horizontal' ? 56 : 60);
      // When the lower bracket starts with several drops, keep their source
      // order where possible. The later opponents still determine each fork.
      let routes = success;
      if (lane === 'loser') {
        const origin = new Map();
        for (const row of rows) {
          for (const node of row) {
            const sources = (incoming.get(node.id) || []).map(e =>
              e.kind === 'loser' ? known.get(e.sourceId)?.center : origin.get(e.sourceId)).filter(Number.isFinite);
            origin.set(node.id, sources.length ? Math.min(...sources) : Infinity);
          }
          row.sort((a,b) => origin.get(a.id) - origin.get(b.id));
        }
        routes = success.filter(e => origin.has(e.sourceId))
          .sort((a,b) => origin.get(a.sourceId) - origin.get(b.sourceId));
      }
      const forest = arrangeArchiveForest(rows, routes, gap, axis);
      forest.stages.forEach((nodes,i) => nodes.forEach(node => {
        const pos = offset + node[posKey];
        put(node, i, lane, pos);
        end = Math.max(end, pos + extent(node));
      }));
    }
    // The two lanes meet only at actual final/qualification matches. Their
    // input may contain several parallel (even cross-paired) finals.
    stages.forEach((nodes,i) => {
      const finals = nodes.filter(n => laneOf(n,i) === 'final').map(node => {
        const feeds = (incoming.get(node.id) || []).map(e => known.get(e.sourceId)).filter(Boolean);
        const center = feeds.length ? feeds.reduce((s,n) => s + n.center, 0) / feeds.length : 0;
        return {node, center};
      }).sort((a,b) => a.center - b.center);
      let cursor = Math.max(0, ...placements[i].map(n => n[posKey] + extent(n) + gap));
      for (const {node,center} of finals) {
        const pos = Math.max(cursor, center - nodeAnchor(node, extent(node)));
        put(node, i, 'final', pos);
        cursor = pos + extent(node) + gap;
        end = Math.max(end, cursor - gap);
      }
    });
    const total = Math.ceil(end);
    return axis === 'horizontal' ? {stages: placements, width: total} : {stages: placements, height: total};
  }
  function orthogonalSegments(points) {
    return points.slice(1).map(([u,v], i) => {
      const [x,y] = points[i];
      return u === x ? {axis:1, at:u, lo:Math.min(y,v), hi:Math.max(y,v)}
        : {axis:0, at:v, lo:Math.min(x,u), hi:Math.max(x,u)};
    });
  }
  // Work in (round, lane) coordinates for both orientations. Reserve the
  // solid paths first. A drop may share a fork with another drop to the
  // same game, never a long run with the winner of its source game.
  function routeDoubleConnectors(plans, boxes) {
    const paths = new Map(), used = [];
    const groups = new Map();
    for (const plan of plans) {
      const key = (plan.edge.kind === 'loser' ? 'L:' : 'W:') + plan.edge.targetId;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(plan);
    }
    const drop = group => group[0].edge.kind === 'loser';
    const ordered = [...groups.values()].sort((a,b) => Number(drop(a)) - Number(drop(b))
      || a[0].u2 - b[0].u2 || a[0].v2 - b[0].v2);
    const hit = (s,b) => s.axis
      ? s.at > b.u0-2 && s.at < b.u1+2 && s.hi > b.v0-2 && s.lo < b.v1+2
      : s.at > b.v0-2 && s.at < b.v1+2 && s.hi > b.u0-2 && s.lo < b.u1+2;
    const overlap = (s,t) => s.axis === t.axis && Math.abs(s.at-t.at) < 3
      ? Math.max(0, Math.min(s.hi,t.hi) - Math.max(s.lo,t.lo)) : 0;
    for (const group of ordered) {
      const end = group[0].u2;
      const start = Math.max(...group.map(p => p.u1), ...boxes.filter(b => b.u1 < end-2).map(b => b.u1));
      const room = end - start;
      const mid = (start + end)/2;
      const tracks = [mid];
      // Keep the outer 10 px clear for the departure/arrival stubs. A
      // through-track there would look like a junction with the next drop.
      for (let d = 4; d <= room/2 - 10 && d <= 60; d += 4) tracks.push(mid-d,mid+d);
      const candidates = group.map(p => {
        const {u1,v1,u2,v2,edge} = p;
        const obstacles = boxes.filter(b => b.id !== edge.sourceId && b.id !== edge.targetId
          && b.u1 > u1-2 && b.u0 < u2+2);
        // Fork at the source edge before continuing along a parallel track.
        // Longer jumps may need to go around an intermediate match.
        const stub = Math.min(6, (u2-u1)/5);
        const split = drop(group) && groups.has('W:' + edge.targetId);
        const entry = split ? v2 + (v1 < v2 ? -9 : 9) : v2;
        const rows = new Set([v1, v1+10, v1-10]);
        for (const b of obstacles) if (b.u0 < start && b.u1 > u1) {
          rows.add(b.v0-8); rows.add(b.v1+8);
        }
        return bend => {
          let best = null;
          for (const row of rows) {
            if (row < 0 || (best && Math.abs(row-v1) >= best.cost)) continue;
            const points = [[u1,v1]];
            if (row !== v1) points.push([u1+stub,v1],[u1+stub,row]);
            points.push([bend,row],[bend,entry]);
            if (split) points.push([u2-stub,entry],[u2-stub,v2]);
            points.push([u2,v2]);
            const clean = points.filter(([x,y],i) => !i || x !== points[i-1][0] || y !== points[i-1][1]);
            const parts = orthogonalSegments(clean);
            if (parts.some(s => obstacles.some(b => hit(s,b)))) continue;
            let cost = Math.abs(row-v1);
            for (const s of parts) for (const t of used) {
              // A short stub at the common endpoint is intentional.
              const length = overlap(s,t);
              if (length > 0 && !(length <= stub + 0.01 && !s.axis &&
                  ((s.lo === u1 && t.lo === u1) || (s.hi === u2 && t.hi === u2)))) cost += 100 + length;
            }
            if (!best || cost < best.cost) best = {cost, points:clean, parts};
            if (!cost) break;
          }
          return best;
        };
      });
      let best = null;
      for (const bend of tracks) {
        const routes = candidates.map(at => at(bend));
        if (routes.some(r => !r)) continue;
        const cost = routes.reduce((sum,r) => sum+r.cost, Math.abs(bend-mid)/10);
        if (!best || cost < best.cost) best = {routes,cost};
        if (!cost) break;
      }
      group.forEach((p,i) => {
        const route = best?.routes[i];
        if (route) {
          paths.set(p,route.points);
          used.push(...route.parts);
        } else {
          const outside = Math.max(p.v1,p.v2,...boxes.map(b => b.v1))+12;
          paths.set(p,[[p.u1,p.v1],[p.u1+6,p.v1],[p.u1+6,outside],[end-6,outside],[end-6,p.v2],[end,p.v2]]);
        }
      });
    }
    return paths;
  }
  // A crossing is not a junction. Leave a small gap in the drop, preserving
  // solid lines and actual forks. When two drops cross, cut only the one
  // running across lanes. Keep each segment ordered for the SVG dash phase.
  function doubleDropSegments(routes) {
    const runs = [], drops = new Map();
    for (const [plan,points] of routes) {
      if (plan.edge.kind === 'loser') drops.set(plan, []);
      for (const part of orthogonalSegments(points)) runs.push({...part, plan});
    }
    for (const s of runs) {
      const output = drops.get(s.plan);
      if (!output) continue;
      const gaps = [];
      for (const t of runs) {
        if (s.axis === t.axis || s.at <= t.lo + 4 || s.at >= t.hi - 4
            || t.at <= s.lo + 4 || t.at >= s.hi - 4) continue;
        if (drops.has(t.plan) && (!s.axis || t.plan.edge.targetId === s.plan.edge.targetId)) continue;
        gaps.push(t.at);
      }
      const point = x => s.axis ? [s.at,x] : [x,s.at];
      let start = s.lo;
      for (const x of gaps.sort((a,b) => a-b)) {
        if (x - 3 > start) output.push([point(start),point(x-3)]);
        start = x + 3;
      }
      if (s.hi > start) output.push([point(start),point(s.hi)]);
    }
    return drops;
  }
  // Scale the existing wiki bracket's centres uniformly. This preserves fork
  // midpoints (including compact first-round blocks) while making room for a
  // taller expanded series. Captions/controls reserve space below its anchor.
  function centerWikiStagesAxis(stages, gap = 30, padding = 8, axis = 'vertical') {
    const sizeKey = axis === 'horizontal' ? 'width' : 'height';
    const posKey = axis === 'horizontal' ? 'left' : 'top';
    let scale = 1;
    for (const stage of stages) {
      const nodes = stage.slice().sort((a, b) => a.baseCenter - b.baseCenter);
      for (let i = 1; i < nodes.length; i++) {
        const prev = nodes[i - 1], next = nodes[i], distance = next.baseCenter - prev.baseCenter;
        if (distance > 0) scale = Math.max(scale, (prev[sizeKey] - prev.anchorOffset + gap + next.anchorOffset) / distance);
      }
    }
    const minimum = Math.min(padding, ...stages.flat().map(n => n.baseCenter * scale - n.anchorOffset));
    const shift = padding - minimum;
    const placements = stages.map(stage => stage.map(n => ({...n, center: n.baseCenter * scale + shift,
      [posKey]: n.baseCenter * scale + shift - n.anchorOffset})));
    const total = Math.ceil(Math.max(0, ...placements.flat().map(n => n[posKey] + n[sizeKey])) + padding);
    return axis === 'horizontal' ? {stages: placements, width: total} : {stages: placements, height: total};
  }
  function centerWikiStages(stages, gap = 30, padding = 8) {
    return centerWikiStagesAxis(stages, gap, padding, 'vertical');
  }
  function centerWikiStagesHorizontal(stages, gap = 24, padding = 8) {
    return centerWikiStagesAxis(stages, gap, padding, 'horizontal');
  }
  const api = {
    connectorAnchor, roundedOrthogonalPath, arrange, arrangeAxis, arrangeArchiveForest, routeDoubleConnectors, doubleDropSegments,
    arrangeBinaryWithByes, arrangeByeHeadCompact, arrangeMultiStageBye, arrangeCrossRelay,
    arrangeDoubleElimination, centerWikiStages, centerWikiStagesHorizontal, orderBinaryStages, orderKnockoutStages
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerLayout = api;
})(typeof window==='undefined' ? globalThis : window);
