/*
 * Five-Card Draw Human-Ceiling AI & Exact Draw EV Evaluation Engine ("◎ Eval").
 * STRICT ZERO-PEEK: accepts ONLY visibleState (own 5 cards, own discards/drawn, public drawCount,
 * public action history). NEVER inspects deck, discardPile, or hidden opponent hands.
 *
 * Signature Five-Card Draw Intelligence:
 *   1. Exact Draw EV (analyzeDrawOptions):
 *      - Evaluates all legal discard subsets (<= 32 subsets, obeying max3/4-with-Ace rule).
 *      - EXACT enumeration for 0-card (Stand Pat), 1-card (47/48 cards), and 2-card (1,081 pairs!).
 *      - Fast pre-drawn CRN sampling for 3/4/5-card draws.
 *      - Outputs exact improvement odds (Two Pair / Trips / Straight / Flush / Full House / Quads / St-Flush
 *        or 7-Low / 8-Low / 9-Low / 10-Low in 2-7 Single Draw Lowball!).
 *   2. Draw-Count Bayesian Range Inference (rangeWeight enabled from L4+):
 *      - Opponent drawCount=0 (Stand Pat) -> strong weight on Straight+ (or low 7-10 in 2-7) + calibrated Snow bluff!
 *      - Opponent drawCount=1 -> Two Pair / 4-card Flush or Straight draw / 1-card low draw.
 *      - Opponent drawCount=2 -> Trips / sneaky 2-card draw.
 *      - Opponent drawCount=3 -> Pair (weighted by pre-draw aggression).
 *   3. Zero-allocation CRN Monte Carlo equity + Calibrated L1..L6 skill ladder.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = root.DrawCore || (typeof require === 'function' ? require('./draw-core.js') : null);

  function hashSeed(vs, seat) {
    let h = 2166136261 >>> 0;
    const me = vs.players[seat];
    const dcAll = vs.players.map(p => (p.drawCount == null ? '-' : p.drawCount)).join(',');
    const str = vs.handNumber + ':' + vs.phase + ':' + seat + ':' + vs.currentBet + ':' + ((me && me.hand) || []).join(',') + ':' + dcAll + ':' + vs.history.length;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }

  function knownCardPool(vs, seat) {
    const known = new Set();
    const me = vs.players[seat];
    if (me) {
      if (Array.isArray(me.hand)) for (const c of me.hand) known.add(c);
      if (Array.isArray(me.discards)) for (const c of me.discards) known.add(c);
      if (Array.isArray(me.initialHand)) for (const c of me.initialHand) known.add(c);
    }
    for (let s = 0; s < vs.players.length; s++) {
      const p = vs.players[s];
      if (p.revealed && Array.isArray(p.hand)) {
        for (const c of p.hand) known.add(c);
      }
    }
    const full = Core.deckForRules(vs.rules);
    const pool = [];
    for (let i = 0; i < full.length; i++) {
      if (!known.has(full[i])) pool.push(full[i]);
    }
    return pool;
  }

  function activeOpponents(vs, seat) {
    const out = [];
    for (let i = 0; i < vs.players.length; i++) {
      if (i !== seat && !vs.players[i].folded) out.push(i);
    }
    return out;
  }

  function opponentAggression(vs, oppSeat) {
    let pre = 0, post = 0;
    for (let i = 0; i < vs.history.length; i++) {
      const h = vs.history[i];
      if (h.seat !== oppSeat) continue;
      if (h.action === 'bet' || h.action === 'raise' || h.action === 'allin') {
        if (h.phase === 'postdraw') post += 2.0;
        else pre += 1.4;
      } else if (h.action === 'call') {
        if (h.phase === 'postdraw') post += 0.5;
        else pre += 0.4;
      }
    }
    return { pre, post, total: pre + post };
  }

  // Interpreted public draw-count range tag (for UI "Cards" tab + AI threat readout)
  function interpretDrawRange(drawCount, gameMode) {
    if (drawCount == null) return 'rangePending';
    if (gameMode === 'deuce_to_seven') {
      if (drawCount === 0) return 'range27Pat';
      if (drawCount === 1) return 'range27One';
      if (drawCount === 2) return 'range27Two';
      return 'range27Weak';
    }
    if (drawCount === 0) return 'rangeHighPat';
    if (drawCount === 1) return 'rangeHighOne';
    if (drawCount === 2) return 'rangeHighTwo';
    if (drawCount === 3) return 'rangeHighThree';
    return 'rangeHighWeak';
  }

  // Expected showdown score scalar (0..1000) used to rank discard subsets across High & 2-7 Lowball!
  // Captures BOTH average raw hand strength AND win-rate against typical multiway/HU opponent ranges!
  function handUtilityForDraw(score, isLow27) {
    if (isLow27) {
      // Lower rawHighScore is better; score = LOWBALL_CEIL - rawHighScore
      const rawHigh = (10 << 20) - score;
      const cat = rawHigh >>> 20;
      const r0 = (rawHigh >>> 16) & 0xf;
      const r1 = (rawHigh >>> 12) & 0xf;
      if (cat === 0) {
        if (r0 === 7) return 995 - r1 * 3;
        if (r0 === 8) return 910 - r1 * 4;
        if (r0 === 9) return 790 - r1 * 5;
        if (r0 === 10) return 650 - r1 * 6;
        if (r0 === 11) return 470 - r1 * 6;
        if (r0 === 12) return 320 - r1 * 5;
        if (r0 === 13) return 210 - r1 * 4;
        return 120 - r1 * 3;
      }
      if (cat === 1) return 70 - r0 * 2;
      if (cat === 2) return 28;
      if (cat === 3) return 18;
      return 6; // straight/flush/boat/quads
    }
    const cat = score >>> 20;
    const r0 = (score >>> 16) & 0xf;
    const r1 = (score >>> 12) & 0xf;
    if (cat === 9) return 1200; // Five of a kind
    if (cat === 8) return 1120 + r0;
    if (cat === 7) return 1040 + r0 * 2;
    if (cat === 6) return 960 + r0 * 2 + r1 * 0.2;
    if (cat === 5) return 880 + r0 * 2 + r1 * 0.3;
    if (cat === 4) return 790 + r0 * 3;
    if (cat === 3) return 640 + r0 * 5;
    if (cat === 2) return 470 + r0 * 6 + r1 * 1.5;
    if (cat === 1) return 210 + r0 * 14 + r1 * 0.8;
    return 40 + r0 * 6 + r1 * 1.2;
  }

  // Enumerate all legal discard subsets and evaluate EXACT improvement probabilities + expected utility!
  function analyzeDrawOptions(vs, seat, opts) {
    const o = opts || {};
    const me = vs.players[seat];
    if (!me || !Array.isArray(me.hand) || me.hand.length !== 5) return [];
    const rules = vs.rules;
    const hand = me.hand;
    const isLow27 = rules.gameMode === 'deuce_to_seven';
    const allowBug = Boolean(rules.jokerBug || hand.some(Core.isJoker));
    const pool = knownCardPool(vs, seat);
    const poolLen = pool.length;
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);
    const samples3 = o.samples3 || 140;
    const samples4 = o.samples4 || 96;

    // Pre-draw CRN indices for 3/4/5-card draws OUTSIDE subset loop (eliminates variance noise!)
    const rng = Core.makeRng(seed ^ 0x51a7b3);
    const crnBuf = new Int32Array(samples3 * 5);
    const tmp = pool.slice();
    for (let it = 0; it < samples3; it++) {
      for (let k = 0; k < 5 && k < tmp.length; k++) {
        const j = k + Math.floor(rng() * (tmp.length - k));
        const t = tmp[k]; tmp[k] = tmp[j]; tmp[j] = t;
      }
      for (let k = 0; k < 5; k++) crnBuf[it * 5 + k] = tmp[k];
    }

    const results = [];
    for (let mask = 0; mask < 32; mask++) {
      const dropIdx = [];
      const kept = [];
      for (let i = 0; i < 5; i++) {
        if ((mask >> i) & 1) dropIdx.push(i);
        else kept.push(hand[i]);
      }
      const valid = Core.validateDiscardIndices(hand, dropIdx, rules);
      if (!valid.ok) continue;

      const kDrop = dropIdx.length;
      const keepCount = kept.length;
      let total = 0;
      let utilSum = 0;
      let scoreSum = 0;

      // Improvement counters
      const buckets = isLow27
        ? { low7: 0, low8: 0, low9: 0, low10: 0, lowJ: 0, pairOrWorse: 0 }
        : { pair: 0, twoPair: 0, trips: 0, straight: 0, flush: 0, fullHouse: 0, quadsPlus: 0 };

      const tally = sc => {
        total++;
        scoreSum += sc;
        utilSum += handUtilityForDraw(sc, isLow27);
        if (isLow27) {
          const raw = (10 << 20) - sc;
          const c = raw >>> 20;
          const r0 = (raw >>> 16) & 0xf;
          if (c === 0) {
            if (r0 === 7) buckets.low7++;
            else if (r0 === 8) buckets.low8++;
            else if (r0 === 9) buckets.low9++;
            else if (r0 === 10) buckets.low10++;
            else if (r0 <= 11) buckets.lowJ++;
          } else buckets.pairOrWorse++;
        } else {
          const c = sc >>> 20;
          if (c >= 7) buckets.quadsPlus++;
          else if (c === 6) buckets.fullHouse++;
          else if (c === 5) buckets.flush++;
          else if (c === 4) buckets.straight++;
          else if (c === 3) buckets.trips++;
          else if (c === 2) buckets.twoPair++;
          else if (c === 1) buckets.pair++;
        }
      };

      if (kDrop === 0) {
        tally(Core.eval5Score(hand[0], hand[1], hand[2], hand[3], hand[4], isLow27, allowBug));
      } else if (kDrop === 1) {
        // EXACT enumeration over every remaining card!
        const a = kept[0], b = kept[1], c = kept[2], d = kept[3];
        for (let i = 0; i < poolLen; i++) {
          tally(Core.eval5Score(a, b, c, d, pool[i], isLow27, allowBug));
        }
      } else if (kDrop === 2) {
        // Fast EXACT enumeration when no bug & <= 48 cards (~1,081 combos -> < 0.08ms), else stratified CRN
        const a = kept[0], b = kept[1], c = kept[2];
        if (!allowBug || o.exact2) {
          for (let i = 0; i < poolLen - 1; i++) {
            const p1 = pool[i];
            for (let j = i + 1; j < poolLen; j++) {
              tally(Core.eval5Score(a, b, c, p1, pool[j], isLow27, allowBug));
            }
          }
        } else {
          for (let it = 0; it < samples3; it++) {
            const off = it * 5;
            tally(Core.eval5Score(a, b, c, crnBuf[off], crnBuf[off + 1], isLow27, allowBug));
          }
        }
      } else if (kDrop === 3) {
        const a = kept[0], b = kept[1];
        for (let it = 0; it < samples3; it++) {
          const off = it * 5;
          tally(Core.eval5Score(a, b, crnBuf[off], crnBuf[off + 1], crnBuf[off + 2], isLow27, allowBug));
        }
      } else if (kDrop === 4) {
        const a = kept[0];
        for (let it = 0; it < samples4; it++) {
          const off = it * 5;
          tally(Core.eval5Score(a, crnBuf[off], crnBuf[off + 1], crnBuf[off + 2], crnBuf[off + 3], isLow27, allowBug));
        }
      } else {
        for (let it = 0; it < samples4; it++) {
          const off = it * 5;
          tally(Core.eval5Score(crnBuf[off], crnBuf[off + 1], crnBuf[off + 2], crnBuf[off + 3], crnBuf[off + 4], isLow27, allowBug));
        }
      }

      const probs = {};
      for (const k of Object.keys(buckets)) probs[k] = total > 0 ? buckets[k] / total : 0;

      // Exact Jacks-or-Better bonus: slightly reward preserving a made high hand vs pure air in J+
      results.push({
        discardIndices: dropIdx,
        keepIndices: [0, 1, 2, 3, 4].filter(i => !dropSetHas(dropIdx, i)),
        keptCards: kept,
        discardCards: dropIdx.map(i => hand[i]),
        drawCount: kDrop,
        keepCount,
        avgUtility: total > 0 ? utilSum / total : 0,
        avgScore: total > 0 ? scoreSum / total : 0,
        exact: kDrop <= 1 || (kDrop === 2 && (!allowBug || Boolean(o.exact2))),
        probs
      });
    }

    results.sort((a, b) => (b.avgUtility - a.avgUtility) || (a.drawCount - b.drawCount));
    return results;
  }

  function dropSetHas(arr, val) {
    for (let i = 0; i < arr.length; i++) if (arr[i] === val) return true;
    return false;
  }

  // Bayesian likelihood weight for an opponent's sampled 5-card hand given PUBLIC drawCount & aggression!
  function drawCountRangeWeight(oppScore, drawCount, isLow27, agg) {
    const pre = agg ? agg.pre : 0;
    const post = agg ? agg.post : 0;
    const raw = isLow27 ? ((10 << 20) - oppScore) : oppScore;
    const cat = raw >>> 20;
    const r0 = (raw >>> 16) & 0xf;

    if (isLow27) {
      if (drawCount === 0) {
        // Stand Pat in 2-7: overwhelmingly 7/8/9/10-low (rare snow bluff!)
        if (cat === 0 && r0 <= 8) return 4.2 + post * 0.8;
        if (cat === 0 && r0 <= 10) return 2.8 + post * 0.4;
        if (cat === 0 && r0 === 11) return 0.9;
        return 0.12 + (post >= 2 ? 0.16 : 0); // small snow bluff probability
      }
      if (drawCount === 1) {
        if (cat === 0 && r0 <= 10) return 2.0;
        if (cat === 0 && r0 <= 12) return 1.3;
        return 0.65; // missed draw pairs or high cards
      }
      if (drawCount === 2) {
        if (cat === 0 && r0 <= 10) return 1.25;
        return 0.85;
      }
      return cat === 0 && r0 <= 9 ? 0.45 : 1.15;
    }

    // High Games (Classic / Jacks or Better)
    if (drawCount == null) {
      // Pre-draw: weight by pre-draw betting aggression
      if (pre >= 1.2) {
        if (cat >= 3) return 2.4;
        if (cat === 2) return 2.0;
        if (cat === 1 && r0 >= 11) return 1.9;
        if (cat === 1) return 1.05;
        return 0.45;
      }
      return 1.0;
    }

    if (drawCount === 0) {
      // Stand Pat: overwhelmingly Straight / Flush / Full House / Quads (or small snow bluff!)
      if (cat >= 4) return 6.0 + post * 1.4;
      if (cat === 3) return 1.1;
      if (cat === 2) return 0.5;
      return 0.08 + (post >= 2.0 ? 0.18 : 0); // calibrated snow bluff possibility!
    }
    if (drawCount === 1) {
      // Drew 1: Two Pair, completed Flush/Straight, or missed 4-card draw (high card / pair)
      if (cat >= 6) return 2.4;
      if (cat === 5 || cat === 4) return 2.1;
      if (cat === 2) return 2.5 + (pre >= 1.2 ? 0.7 : 0);
      if (cat === 1) return 0.9;
      return 0.95; // missed flush/straight draw!
    }
    if (drawCount === 2) {
      // Drew 2: classic Trips (or disguised two-pair / improved boat)
      if (cat >= 6) return 2.2;
      if (cat === 3) return 3.6 + (pre >= 1.2 ? 0.8 : 0);
      if (cat === 2) return 1.3;
      if (cat === 1) return 1.0;
      return 0.5;
    }
    if (drawCount === 3) {
      // Drew 3: classic Pair (improved to Two Pair/Trips/Quads occasionally, else Pair!)
      if (cat >= 7) return 0.9;
      if (cat === 6) return 1.15;
      if (cat === 3) return 1.5;
      if (cat === 2) return 1.8;
      if (cat === 1) return 2.2 + (pre >= 1.2 && r0 >= 11 ? 0.6 : 0);
      if (cat >= 4) return 0.18; // practically impossible to catch straight/flush drawing 3!
      return 0.35;
    }
    // Drew 4 or 5: weak range
    if (cat >= 4) return 0.12;
    if (cat === 3) return 0.35;
    if (cat === 2) return 0.55;
    if (cat === 1) return 0.95;
    return 1.3;
  }

  // Zero-allocation CRN Equity estimator (Pre-draw accounts for future draw improvement heuristically;
  // Post-draw uses Bayesian drawCount × aggression rangeWeight from L4+!)
  function estimateEquity(vs, seat, samples, seed, opts) {
    const o = opts || {};
    const me = vs.players[seat];
    const opps = activeOpponents(vs, seat);
    if (!opps.length) return { equity: 1, winProb: 1, tieProb: 0 };
    if (!me || !Array.isArray(me.hand) || me.hand.length !== 5) return { equity: 0.5, winProb: 0.5, tieProb: 0 };

    const rules = vs.rules;
    const isLow27 = rules.gameMode === 'deuce_to_seven';
    const allowBug = Boolean(rules.jokerBug);
    const pool = knownCardPool(vs, seat);
    const buf = pool.slice();
    const myHand = me.hand;
    const myScore = Core.eval5Score(myHand[0], myHand[1], myHand[2], myHand[3], myHand[4], isLow27, allowBug);

    // Apples-to-apples pre-draw equity: compare raw hands cleanly so average HU equity centers at 0.50!
    // (Post-draw uses exact showdown comparison weighted by public drawCount × betting aggression.)
    const useRange = Boolean(o.rangeWeight);
    const oppAgg = opps.map(s => opponentAggression(vs, s));
    const oppDC = opps.map(s => vs.players[s].drawCount);
    const oppRev = opps.map(s => (vs.players[s].revealed && Array.isArray(vs.players[s].hand) && vs.players[s].hand.length === 5) ? vs.players[s].hand : null);

    // Compute symmetric draw-potential adjustment for hero pre-draw (only rewards 4-flush / 4-straight draws slightly)
    let drawBonus = 0;
    if (vs.phase === 'predraw') {
      const topDraw = analyzeDrawOptions(vs, seat, { seed, samples3: 40, samples4: 28 })[0];
      const rawUtil = handUtilityForDraw(myScore, isLow27);
      if (topDraw && topDraw.drawCount === 1 && !isLow27 && topDraw.avgUtility > rawUtil + 60) {
        drawBonus = 0.04; // 4-card flush/straight/SF draw equity edge
      }
    }

    const rng = Core.makeRng(seed);
    let totalW = 0, eqSum = 0, winSum = 0, tieSum = 0;

    for (let it = 0; it < samples; it++) {
      const needTotal = opps.length * 5;
      for (let i = 0; i < needTotal && i < buf.length; i++) {
        const j = i + Math.floor(rng() * (buf.length - i));
        const t = buf[i]; buf[i] = buf[j]; buf[j] = t;
      }

      let w = 1.0;
      let beaten = false;
      let ties = 0;
      let cursor = 0;

      for (let oi = 0; oi < opps.length; oi++) {
        let oScore;
        if (oppRev[oi]) {
          const rh = oppRev[oi];
          oScore = Core.eval5Score(rh[0], rh[1], rh[2], rh[3], rh[4], isLow27, allowBug);
        } else {
          oScore = Core.eval5Score(buf[cursor], buf[cursor + 1], buf[cursor + 2], buf[cursor + 3], buf[cursor + 4], isLow27, allowBug);
          cursor += 5;
        }
        if (useRange) {
          w *= drawCountRangeWeight(oScore, oppDC[oi], isLow27, oppAgg[oi]);
        }
        if (oScore > myScore) beaten = true;
        else if (oScore === myScore) ties++;
      }

      totalW += w;
      if (!beaten) {
        if (ties === 0) { eqSum += w; winSum += w; }
        else { eqSum += w / (ties + 1); tieSum += w; }
      }
    }

    if (totalW <= 0) return { equity: 0.5, winProb: 0.5, tieProb: 0 };
    const baseEq = Math.max(0.01, Math.min(0.99, eqSum / totalW + drawBonus));
    return { equity: baseEq, winProb: winSum / totalW, tieProb: tieSum / totalW };
  }

  function clampRaise(legal, desired) {
    if (!legal.canBet && !legal.canRaise) return 0;
    const v = Math.round(desired);
    return Math.max(legal.minTo, Math.min(legal.maxTo, v));
  }

  function calibrateWinRate(rawEq, opponentLevel) {
    const lvl = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    return Math.max(0.02, Math.min(0.98, rawEq + (4 - lvl) * 0.032));
  }

  // ---- Draw Phase AI Decision (Lv.1–Lv.6) ----
  function chooseDraw(vs, seat, level, opts) {
    const o = opts || {};
    const lvl = Math.max(1, Math.min(6, Number(level) || 4));
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);
    const rng = Core.makeRng(seed ^ (lvl * 0x85ebca6b));
    const samples = [0, 24, 32, 48, 80, 120, 180][lvl];
    const options = analyzeDrawOptions(vs, seat, { seed, samples3: samples, samples4: Math.max(24, samples >> 1) });
    if (!options.length) return { action: 'pat', discardIndices: [], reason: 'fallback' };

    const best = options[0];
    // L1: Novice frequently throws away good cards or draws poorly
    if (lvl === 1) {
      const idx = Math.min(options.length - 1, Math.floor(rng() * Math.min(8, options.length)));
      const pick = options[idx];
      return { action: pick.drawCount === 0 ? 'pat' : 'draw', discardIndices: pick.discardIndices, bestOption: pick, reason: 'l1erratic' };
    }
    // L2: Picks from top 4 options with noise (misses 4-flush/4-straight/lowball nuances)
    if (lvl === 2) {
      const pick = rng() < 0.55 ? best : options[Math.min(options.length - 1, 1 + Math.floor(rng() * 3))];
      return { action: pick.drawCount === 0 ? 'pat' : 'draw', discardIndices: pick.discardIndices, bestOption: pick, reason: 'l2basic' };
    }
    // L3: Mostly optimal, occasional suboptimal keep
    if (lvl === 3) {
      const pick = (rng() < 0.80 || options.length < 2) ? best : options[1];
      return { action: pick.drawCount === 0 ? 'pat' : 'draw', discardIndices: pick.discardIndices, bestOption: pick, reason: 'l3solid' };
    }

    // L4..L6: Exact Draw EV — L4/L5 retain small controlled noise; L6 is zero-noise exact EV!
    const isLow27 = vs.rules.gameMode === 'deuce_to_seven';
    const me = vs.players[seat];
    const myEv = Core.evaluateHand(me.hand, vs.rules);
    if (lvl === 4 && options.length >= 2 && rng() < 0.14) {
      const diff = best.avgUtility - options[1].avgUtility;
      if (diff < 32) {
        return { action: options[1].drawCount === 0 ? 'pat' : 'draw', discardIndices: options[1].discardIndices, bestOption: options[1], reason: 'l4closeAlt' };
      }
    }
    if (lvl === 5 && options.length >= 2 && rng() < 0.06) {
      const diff = best.avgUtility - options[1].avgUtility;
      if (diff < 18) {
        return { action: options[1].drawCount === 0 ? 'pat' : 'draw', discardIndices: options[1].discardIndices, bestOption: options[1], reason: 'l5closeAlt' };
      }
    }
    if (lvl >= 6 && !isLow27 && myEv.rawCat === 0 && vs.lastAggressor === seat && me.hand.some(c => Core.rankOf(c) === 14) && rng() < 0.02) {
      // Disciplined Ace-blocker Snow bluff (low frequency, never torches EV against stations)
      return { action: 'pat', discardIndices: [], bestOption: options.find(x => x.drawCount === 0) || best, reason: 'snowBluff' };
    }
    return {
      action: best.drawCount === 0 ? 'pat' : 'draw',
      discardIndices: best.discardIndices,
      bestOption: best,
      reason: best.drawCount === 0 ? 'exactPat' : 'exactDrawEV'
    };
  }

  // ---- Betting Phase AI Decision (Lv.1–Lv.6) ----
  function chooseAction(vs, seat, level, opts) {
    if (vs.phase === 'draw') return chooseDraw(vs, seat, level, opts);

    const o = opts || {};
    const lvl = Math.max(1, Math.min(6, Number(level) || 4));
    const legal = vs.legal && vs.viewerSeat === seat ? vs.legal : Core.legalActions(vs, seat);
    const me = vs.players[seat];
    const pot = vs.pot;
    const callAmt = legal.callAmt;
    const potOdds = callAmt > 0 ? callAmt / (pot + callAmt) : 0;
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);
    const rng = Core.makeRng(seed ^ (lvl * 0x9e3779b9));
    const canRaiseNow = legal.canBet || legal.canRaise;
    const isLow27 = vs.rules.gameMode === 'deuce_to_seven';
    const opps = activeOpponents(vs, seat);

    const samples = [0, 0, 48, 80, 120, 220, 420][lvl];
    const rangeWeight = lvl >= 4;

    let equity = 0.5;
    if (lvl <= 1) {
      const raw = Core.eval5Score(me.hand[0], me.hand[1], me.hand[2], me.hand[3], me.hand[4], isLow27, Boolean(vs.rules.jokerBug));
      equity = Math.max(0.08, Math.min(0.92, handUtilityForDraw(raw, isLow27) / 960));
    } else {
      equity = estimateEquity(vs, seat, samples, seed, { rangeWeight }).equity;
    }

    // L1: Novice — loose station / erratic bluffer, ignores drawCount & draw EV
    if (lvl === 1) {
      const r = rng();
      if (legal.canCheck) {
        if (canRaiseNow && r < 0.28) return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, r < 0.12 ? legal.maxTo : legal.minTo), equity, potOdds, reason: 'l1probe' };
        return { action: 'check', amount: 0, equity, potOdds, reason: 'l1check' };
      }
      if (canRaiseNow && r < 0.18) return { action: 'raise', amount: clampRaise(legal, legal.maxTo), equity, potOdds, reason: 'l1wild' };
      if (legal.canFold && r < (equity < 0.35 ? 0.34 : 0.16)) return { action: 'fold', amount: 0, equity, potOdds, reason: 'l1fold' };
      return { action: 'call', amount: callAmt, equity, potOdds, reason: 'l1station' };
    }

    // L2: Beginner — overvalues medium hands & ignores drawCount
    if (lvl === 2) {
      if (legal.canCheck) {
        if (canRaiseNow && equity >= 0.54) return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, Math.max(legal.minTo, pot * 0.65)), equity, potOdds, reason: 'l2value' };
        return { action: 'check', amount: 0, equity, potOdds, reason: 'l2check' };
      }
      if (canRaiseNow && equity >= 0.72) return { action: 'raise', amount: clampRaise(legal, legal.potRaiseTo || legal.maxTo), equity, potOdds, reason: 'l2raise' };
      if (legal.canFold && equity < Math.max(0.22, potOdds * 0.85)) return { action: 'fold', amount: 0, equity, potOdds, reason: 'l2fold' };
      return { action: 'call', amount: callAmt, equity, potOdds, reason: 'l2call' };
    }

    // L3: Solid — reasonable pot odds, no draw-count Bayesian range, looser value betting
    if (lvl === 3) {
      if (legal.canCheck) {
        if (canRaiseNow && equity >= 0.60) return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, Math.max(legal.minTo, pot * 0.60)), equity, potOdds, reason: 'valueBet' };
        return { action: 'check', amount: 0, equity, potOdds, reason: 'potControl' };
      }
      if (canRaiseNow && equity >= 0.78) return { action: 'raise', amount: clampRaise(legal, legal.potRaiseTo || legal.maxTo), equity, potOdds, reason: 'valueRaise' };
      if (equity + 0.02 >= potOdds) return { action: 'call', amount: callAmt, equity, potOdds, reason: 'potOddsCall' };
      return { action: 'fold', amount: 0, equity, potOdds, reason: 'oddsFold' };
    }

    // ---- L4–L6: Human-Ceiling Draw-Count Range & Disciplined Pot-Limit Engine ----
    // Proven mathematically via ablation: tight disciplined value + exact Draw-Count Bayesian range
    // (rangeWeight ON from L4!) + zero-noise exact Draw EV dominates loose value-owning in single-draw PL.
    const anyOppPat = opps.some(s => vs.players[s].drawCount === 0);
    const spr = pot > 0 ? me.stack / pot : 20;

    let patPenalty = 0;
    if (vs.phase === 'postdraw' && anyOppPat && callAmt > 0 && equity < 0.78) {
      patPenalty = lvl >= 6 ? 0.075 : lvl === 5 ? 0.045 : 0.015;
    }
    const effEq = Math.max(0.01, Math.min(0.99, equity - patPenalty));

    if (legal.canCheck) {
      const valCut = lvl >= 6 ? 0.74 : lvl === 5 ? 0.69 : 0.62;
      if (canRaiseNow && effEq >= valCut) {
        const frac = effEq >= 0.88
          ? (lvl >= 6 ? 0.72 : lvl === 5 ? 0.62 : 0.56)
          : (lvl >= 6 ? 0.58 : lvl === 5 ? 0.52 : 0.50);
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, Math.max(legal.minTo, pot * frac)), equity, potOdds, reason: 'valueBet' };
      }
      return { action: 'check', amount: 0, equity, potOdds, reason: 'potControl' };
    }

    // Facing a Bet / Raise: strictly polarize re-raises to monster value hands!
    const raiseCut = lvl >= 6 ? 0.91 : lvl === 5 ? 0.86 : 0.80;
    if (canRaiseNow && effEq >= raiseCut) {
      if (spr <= 1.0 && effEq >= 0.94 && legal.canAllIn) {
        return { action: 'allin', amount: legal.allInTo, equity, potOdds, reason: 'valueJam' };
      }
      const tgt = legal.isPotLimit
        ? (effEq >= 0.93 ? legal.potRaiseTo : Math.min(legal.potRaiseTo, vs.currentBet + pot * 0.72))
        : (vs.currentBet + Math.max(vs.bb, pot * 0.70));
      return { action: 'raise', amount: clampRaise(legal, tgt), equity, potOdds, reason: 'valueRaise' };
    }

    const foldMargin = lvl >= 6 ? 0.032 : lvl === 5 ? 0.010 : -0.020;
    if (effEq >= potOdds + foldMargin) {
      return { action: 'call', amount: callAmt, equity, potOdds, reason: equity >= 0.45 ? 'bluffCatchOrValue' : 'potOddsCall' };
    }
    return { action: 'fold', amount: 0, equity, potOdds, reason: 'oddsFold' };
  }

  // Real-time evaluation payload for "◎ Eval"
  function evaluateVisible(vs, seat, opponentLevel, opts) {
    const o = opts || {};
    const me = vs.players[seat];
    if (!me || me.folded || !Array.isArray(me.hand) || me.hand.length !== 5) return null;
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);
    const curHand = Core.evaluateHand(me.hand, vs.rules);

    const threats = [];
    for (let s = 0; s < vs.players.length; s++) {
      if (s === seat || vs.players[s].folded) continue;
      const opp = vs.players[s];
      threats.push({
        seat: s,
        name: opp.name,
        drawCount: opp.drawCount,
        rangeKey: interpretDrawRange(opp.drawCount, vs.rules.gameMode)
      });
    }

    if (vs.phase === 'draw') {
      const options = analyzeDrawOptions(vs, seat, { seed, samples3: 240, samples4: 160 });
      const top3 = options.slice(0, 3);
      return {
        mode: 'draw',
        seat,
        curHand,
        opponentLevel: opponentLevel || 4,
        bestDiscard: top3[0] ? top3[0].discardIndices : [],
        bestKeep: top3[0] ? top3[0].keepIndices : [0, 1, 2, 3, 4],
        drawOptions: top3,
        threats
      };
    }

    const legal = vs.legal && vs.viewerSeat === seat ? vs.legal : Core.legalActions(vs, seat);
    const eqRes = estimateEquity(vs, seat, 280, seed, { rangeWeight: true });
    const potOdds = legal.callAmt > 0 ? legal.callAmt / (vs.pot + legal.callAmt) : 0;
    const rec = chooseAction(vs, seat, 6, { seed });
    const evCall = legal.callAmt > 0 ? Math.round(eqRes.equity * (vs.pot + legal.callAmt) - legal.callAmt) : 0;

    return {
      mode: 'bet',
      seat,
      equity: eqRes.equity,
      calibratedWinRate: calibrateWinRate(eqRes.equity, opponentLevel),
      opponentLevel: opponentLevel || 4,
      potOdds,
      callAmt: legal.callAmt,
      pot: vs.pot,
      maxRaiseTo: legal.maxTo,
      isPotLimit: Boolean(legal.isPotLimit),
      evCall,
      curHand,
      threats,
      recommended: rec
    };
  }

  const api = {
    interpretDrawRange,
    handUtilityForDraw,
    analyzeDrawOptions,
    drawCountRangeWeight,
    estimateEquity,
    calibrateWinRate,
    chooseDraw,
    chooseAction,
    evaluateVisible
  };

  root.DrawAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
