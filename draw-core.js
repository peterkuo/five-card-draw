/*
 * Five-Card Draw Poker Core Engine — pure deterministic JS, zero external dependencies.
 * Card IDs strictly match poker-cards.js:
 *   0..51: suit = (id / 13) | 0 (0=C,1=D,2=H,3=S), face = id % 13 (0=A..12=K)
 *   53: JR (Red / Bug Joker, optional 53-card deck)
 *
 * Supports THREE classic Five-Card Draw modes (1-click switch):
 *   1. Classic Five-Card Draw (classic, default): SB/BB (Heads-Up BTN=SB), predraw -> draw -> postdraw -> showdown
 *   2. Jacks or Better Open (jacks_or_better): Ante only, opener MUST hold JJ+ pre-draw; all-check carries pot over!
 *   3. 2-7 Single Draw Lowball (deuce_to_seven): SB/BB, Aces HIGH, straights/flushes HURT, 7-5-4-3-2 offsuit is #1 nuts!
 *
 * Options synced across rules, DRAW5-RECORD v1, URL links, puzzles, P2P & AI:
 *   - limitType: 'pot' (exact WSOP currentBet + pot + callAmt) | 'no' | 'fixed'
 *   - maxDrawMode: '5' (0..5) | '3ace' (0..3, or 4 when keeping an Ace/Bug!)
 *   - jokerBug: false (52 cards) | true (53 cards w/ JR Bug: Ace/Straight/Flush/Five-of-a-Kind or best low in 2-7)
 *   - playerCount: 2..6 (default 5)
 *
 * Exact WSOP incomplete all-in raise (raiseId), multi-layer Side Pots, Uncalled Bet refund,
 * mid-draw discardPile reshuffle (NEVER returns current player's own just-discarded cards!),
 * strict zero-peek visibleState isolation, hand-written cloneState, and 10 classic puzzles.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const SUIT_CODES = ['C', 'D', 'H', 'S'];
  const SUIT_SYMS = ['♣', '♦', '♥', '♠'];
  const FACE_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const JOKER_RED = 53;
  const PHASES = ['predraw', 'draw', 'postdraw', 'showdown'];

  const FULL52 = new Array(52);
  for (let i = 0; i < 52; i++) FULL52[i] = i;
  const FULL53 = FULL52.concat([JOKER_RED]);

  const HAND_CAT_KEYS = [
    'handHighCard', 'handPair', 'handTwoPair', 'handTrips', 'handStraight',
    'handFlush', 'handFullHouse', 'handQuads', 'handStraightFlush', 'handRoyalFlush', 'handFiveKind'
  ];

  const cleanZero = n => (n === 0 ? 0 : n);
  const isJoker = id => id === JOKER_RED || id === 52;
  const suitOf = id => isJoker(id) ? 2 : ((id / 13) | 0);
  const faceOf = id => isJoker(id) ? id : (id % 13);
  const rankOf = id => {
    if (isJoker(id)) return 14;
    const f = id % 13;
    return f === 0 ? 14 : f + 1;
  };
  const rankLabel = r => (r === 14 ? 'A' : r === 13 ? 'K' : r === 12 ? 'Q' : r === 11 ? 'J' : String(r));
  const cardCode = id => {
    if (id === JOKER_RED) return 'JR';
    if (id === 52) return 'JB';
    if (id >= 0 && id < 52) return SUIT_CODES[(id / 13) | 0] + FACE_LABELS[id % 13];
    return '??';
  };
  const cardLabel = id => {
    if (id === JOKER_RED) return '★JR';
    if (id === 52) return '★JB';
    if (id >= 0 && id < 52) return SUIT_SYMS[(id / 13) | 0] + FACE_LABELS[id % 13];
    return '??';
  };

  function parseCard(str) {
    if (typeof str !== 'string') return -1;
    let s = str.trim().toUpperCase().replace('♣', 'C').replace('♦', 'D').replace('♥', 'H').replace('♠', 'S').replace('★', '');
    if (s === 'JR' || s === 'RJ' || s === 'BUG' || s === 'JK') return JOKER_RED;
    if (s === 'JB' || s === 'BJ') return 52;
    if (s.length < 2) return -1;
    if (s.length === 2) {
      if (s[1] === 'T' && SUIT_CODES.indexOf(s[0]) !== -1) s = s[0] + '10';
      else if (s[0] === 'T' && SUIT_CODES.indexOf(s[1]) !== -1) s = '10' + s[1];
    }
    let sc = SUIT_CODES.indexOf(s[0]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(1));
      if (f !== -1) return sc * 13 + f;
    }
    sc = SUIT_CODES.indexOf(s[s.length - 1]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(0, -1));
      if (f !== -1) return sc * 13 + f;
    }
    return -1;
  }

  function deckForRules(rules) {
    return (rules && rules.jokerBug) ? FULL53.slice() : FULL52.slice();
  }

  function deckSizeOf(rules) {
    return (rules && rules.jokerBug) ? 53 : 52;
  }

  function isCardInDeck(id, rules) {
    if (!Number.isInteger(id)) return false;
    if (id >= 0 && id <= 51) return true;
    return Boolean(rules && rules.jokerBug && id === JOKER_RED);
  }

  const RULE_PRESETS = {
    classic: {
      preset: 'classic',
      gameMode: 'classic', // classic | jacks_or_better | deuce_to_seven
      limitType: 'pot',    // pot | no | fixed
      playerCount: 5,      // 2..6
      sb: 10,
      bb: 20,
      anteEnabled: false,
      anteAmt: 10,
      buyInBB: 100,        // 50 | 100 | 200
      maxDrawMode: '5',    // '5' | '3ace'
      jokerBug: false,
      limitCap: 4
    },
    classic_nl: {
      preset: 'classic_nl',
      gameMode: 'classic',
      limitType: 'no',
      playerCount: 5,
      sb: 10,
      bb: 20,
      anteEnabled: false,
      anteAmt: 10,
      buyInBB: 100,
      maxDrawMode: '5',
      jokerBug: false,
      limitCap: 4
    },
    jacks_or_better: {
      preset: 'jacks_or_better',
      gameMode: 'jacks_or_better',
      limitType: 'fixed',
      playerCount: 5,
      sb: 10,
      bb: 20,
      anteEnabled: true,
      anteAmt: 10,
      buyInBB: 100,
      maxDrawMode: '3ace',
      jokerBug: false,
      limitCap: 4
    },
    deuce_to_seven: {
      preset: 'deuce_to_seven',
      gameMode: 'deuce_to_seven',
      limitType: 'no',
      playerCount: 5,
      sb: 10,
      bb: 20,
      anteEnabled: false,
      anteAmt: 10,
      buyInBB: 100,
      maxDrawMode: '5',
      jokerBug: false,
      limitCap: 4
    }
  };

  function normalizeRules(input) {
    const base = input && RULE_PRESETS[input.preset] ? RULE_PRESETS[input.preset] : RULE_PRESETS.classic;
    const r = Object.assign({}, base, input || {});
    if (!['classic', 'jacks_or_better', 'deuce_to_seven'].includes(r.gameMode)) r.gameMode = 'classic';
    if (!['pot', 'no', 'fixed'].includes(r.limitType)) r.limitType = 'pot';
    r.playerCount = Math.max(2, Math.min(6, Math.round(Number(r.playerCount) || 5)));
    r.sb = Math.max(1, Math.round(Number(r.sb) || 10));
    r.bb = Math.max(r.sb * 2, Math.round(Number(r.bb) || 20));
    r.anteEnabled = r.gameMode === 'jacks_or_better' ? true : Boolean(r.anteEnabled);
    r.anteAmt = Math.max(1, Math.round(Number(r.anteAmt) || 10));
    r.buyInBB = [50, 100, 200].includes(Number(r.buyInBB)) ? Number(r.buyInBB) : 100;
    r.maxDrawMode = r.maxDrawMode === '3ace' ? '3ace' : '5';
    r.jokerBug = Boolean(r.jokerBug);
    r.limitCap = Math.max(2, Math.min(6, Math.round(Number(r.limitCap) || 4)));
    if (!RULE_PRESETS[r.preset]) {
      r.preset = r.gameMode === 'jacks_or_better' ? 'jacks_or_better'
        : r.gameMode === 'deuce_to_seven' ? 'deuce_to_seven'
        : r.limitType === 'no' ? 'classic_nl' : 'classic';
    }
    return r;
  }

  function ruleShortTag(rules) {
    const r = normalizeRules(rules);
    const lim = r.limitType === 'pot' ? 'PL' : r.limitType === 'no' ? 'NL' : 'FL';
    const gm = r.gameMode === 'jacks_or_better' ? 'J+' : r.gameMode === 'deuce_to_seven' ? '2-7' : 'Draw5';
    const bug = r.jokerBug ? '·Bug' : '';
    const d3 = r.maxDrawMode === '3ace' ? '·≤3A' : '';
    return lim + ' ' + gm + d3 + bug;
  }

  function encodeRulesParam(rules) {
    const r = normalizeRules(rules);
    return [
      r.gameMode, r.limitType, r.playerCount, r.sb, r.bb, r.buyInBB,
      r.anteEnabled ? r.anteAmt : 0, r.maxDrawMode, r.jokerBug ? 1 : 0, r.limitCap
    ].join('.');
  }

  function decodeRulesParam(str) {
    if (!str || typeof str !== 'string') return normalizeRules();
    const parts = str.split('.');
    if (parts.length < 6) return normalizeRules();
    const gameMode = ['classic', 'jacks_or_better', 'deuce_to_seven'].includes(parts[0]) ? parts[0] : 'classic';
    const limitType = ['pot', 'no', 'fixed'].includes(parts[1]) ? parts[1] : 'pot';
    const anteVal = Number(parts[6]) || 0;
    return normalizeRules({
      gameMode,
      limitType,
      playerCount: Number(parts[2]) || 5,
      sb: Number(parts[3]) || 10,
      bb: Number(parts[4]) || 20,
      buyInBB: Number(parts[5]) || 100,
      anteEnabled: gameMode === 'jacks_or_better' ? true : anteVal > 0,
      anteAmt: anteVal > 0 ? anteVal : 10,
      maxDrawMode: parts[7] === '3ace' ? '3ace' : '5',
      jokerBug: parts[8] === '1',
      limitCap: Number(parts[9]) || 4
    });
  }

  function unitBetOf(rules, phase) {
    if (rules.limitType === 'fixed') return phase === 'postdraw' ? rules.bb * 2 : rules.bb;
    return rules.bb;
  }

  // ---- Deterministic PRNG (Mulberry32) ----
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(deck, rngFn) {
    const out = deck.slice();
    const r = rngFn || (() => {
      if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
        const b = new Uint32Array(1);
        globalThis.crypto.getRandomValues(b);
        return b[0] / 4294967296;
      }
      return Math.random();
    });
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  // ---- Fast Zero-Allocation 5-Card Evaluator (High, 2-7 Lowball, & Strict Bug Joker) ----
  // allowWheel = true for High games (A-2-3-4-5), false for 2-7 Lowball (A is strictly high!)
  function eval5NoJoker(c0, c1, c2, c3, c4, allowWheel) {
    const s0 = (c0 / 13) | 0, s1 = (c1 / 13) | 0, s2 = (c2 / 13) | 0, s3 = (c3 / 13) | 0, s4 = (c4 / 13) | 0;
    const isFlush = s0 === s1 && s1 === s2 && s2 === s3 && s3 === s4;

    const f0 = c0 % 13, f1 = c1 % 13, f2 = c2 % 13, f3 = c3 % 13, f4 = c4 % 13;
    const r0 = f0 === 0 ? 14 : f0 + 1;
    const r1 = f1 === 0 ? 14 : f1 + 1;
    const r2 = f2 === 0 ? 14 : f2 + 1;
    const r3 = f3 === 0 ? 14 : f3 + 1;
    const r4 = f4 === 0 ? 14 : f4 + 1;

    const mask = (1 << r0) | (1 << r1) | (1 << r2) | (1 << r3) | (1 << r4);
    let strHigh = 0;
    for (let h = 14; h >= 6; h--) {
      const need = 0x1f << (h - 4);
      if ((mask & need) === need) { strHigh = h; break; }
    }
    if (!strHigh && allowWheel && (mask & 0x403c) === 0x403c) strHigh = 5;

    if (isFlush && strHigh) return (8 << 20) | (strHigh << 16);

    let a = r0, b = r1, c = r2, d = r3, e = r4, t;
    if (a < b) { t = a; a = b; b = t; }
    if (c < d) { t = c; c = d; d = t; }
    if (a < c) { t = a; a = c; c = t; }
    if (b < d) { t = b; b = d; d = t; }
    if (b < c) { t = b; b = c; c = t; }
    if (d < e) { t = d; d = e; e = t; }
    if (c < d) { t = c; c = d; d = t; }
    if (b < c) { t = b; b = c; c = t; }
    if (a < b) { t = a; a = b; b = t; }

    if (isFlush) return (5 << 20) | (a << 16) | (b << 12) | (c << 8) | (d << 4) | e;
    if (strHigh) return (4 << 20) | (strHigh << 16);
    if (a === d) return (7 << 20) | (a << 16) | (e << 12);
    if (b === e) return (7 << 20) | (b << 16) | (a << 12);
    if (a === c && d === e) return (6 << 20) | (a << 16) | (d << 12);
    if (a === b && c === e) return (6 << 20) | (c << 16) | (a << 12);
    if (a === c) return (3 << 20) | (a << 16) | (d << 12) | (e << 8);
    if (b === d) return (3 << 20) | (b << 16) | (a << 12) | (e << 8);
    if (c === e) return (3 << 20) | (c << 16) | (a << 12) | (b << 8);
    if (a === b && c === d) return (2 << 20) | (a << 16) | (c << 12) | (e << 8);
    if (a === b && d === e) return (2 << 20) | (a << 16) | (d << 12) | (c << 8);
    if (b === c && d === e) return (2 << 20) | (b << 16) | (d << 12) | (a << 8);
    if (a === b) return (1 << 20) | (a << 16) | (c << 12) | (d << 8) | (e << 4);
    if (b === c) return (1 << 20) | (b << 16) | (a << 12) | (d << 8) | (e << 4);
    if (c === d) return (1 << 20) | (c << 16) | (a << 12) | (b << 8) | (e << 4);
    if (d === e) return (1 << 20) | (d << 16) | (a << 12) | (b << 8) | (c << 4);
    return (a << 16) | (b << 12) | (c << 8) | (d << 4) | e;
  }

  // Exact Bug Joker evaluation for High games:
  // Bug plays as an Ace, OR completes a Straight, Flush, or Straight Flush (4 Aces + Bug = Five Aces!).
  function eval5HighWithBug(c0, c1, c2, c3, c4) {
    const raw = [c0, c1, c2, c3, c4];
    const nonBug = [];
    for (let i = 0; i < 5; i++) if (!isJoker(raw[i])) nonBug.push(raw[i]);
    if (nonBug.length === 5) return eval5NoJoker(c0, c1, c2, c3, c4, true);

    const a = nonBug[0], b = nonBug[1], c = nonBug[2], d = nonBug[3];
    const used = new Set(nonBug);
    const ranks = nonBug.map(id => { const f = id % 13; return f === 0 ? 14 : f + 1; });
    const suits = nonBug.map(id => (id / 13) | 0);

    // Special 5-of-a-kind Aces check (4 Aces + Bug)
    if (ranks[0] === 14 && ranks[1] === 14 && ranks[2] === 14 && ranks[3] === 14) {
      return (9 << 20) | (14 << 16);
    }

    let best = -1;
    const tryCard = cid => {
      if (used.has(cid)) return;
      const sc = eval5NoJoker(a, b, c, d, cid, true);
      if (sc > best) best = sc;
    };

    // 1. Bug plays as an Ace (pick any unused Ace suit)
    for (let s = 0; s < 4; s++) tryCard(s * 13);

    // 2. If all 4 non-bug cards share a suit, test highest missing card of that suit (covers Flush & Straight Flush!)
    const allSameSuit = suits[0] === suits[1] && suits[1] === suits[2] && suits[2] === suits[3];
    if (allSameSuit) {
      const s = suits[0];
      for (let f = 0; f < 13; f++) tryCard(s * 13 + f);
    }

    // 3. Straight completion: if 4 distinct ranks fit within a 5-card straight window (including A-2-3-4-5 wheel)
    let mask = 0;
    for (let i = 0; i < 4; i++) mask |= (1 << ranks[i]);
    let pop = 0;
    for (let t = mask; t; t >>>= 1) pop += (t & 1);
    if (pop === 4) {
      const tryWindow = win => {
        if ((mask & win) === mask) {
          const miss = win & ~mask;
          for (let r = 2; r <= 14; r++) {
            if (miss & (1 << r)) {
              const face = r === 14 ? 0 : r - 1;
              for (let s = 0; s < 4; s++) tryCard(s * 13 + face);
            }
          }
        }
      };
      for (let h = 14; h >= 6; h--) tryWindow(0x1f << (h - 4));
      tryWindow(0x403c);
    }
    return best;
  }

  // Exact 2-7 Lowball evaluator with optional Bug (picks the lowest possible non-paired/non-straight/non-flush substitute!)
  const LOWBALL_CEIL = 10 << 20;
  function eval5Low27Raw(c0, c1, c2, c3, c4) {
    if (!isJoker(c0) && !isJoker(c1) && !isJoker(c2) && !isJoker(c3) && !isJoker(c4)) {
      return eval5NoJoker(c0, c1, c2, c3, c4, false);
    }
    const raw = [c0, c1, c2, c3, c4];
    const nonBug = [];
    for (let i = 0; i < 5; i++) if (!isJoker(raw[i])) nonBug.push(raw[i]);
    const used = new Set(nonBug);
    let minBad = Infinity;
    for (let cid = 0; cid < 52; cid++) {
      if (used.has(cid)) continue;
      const sc = eval5NoJoker(nonBug[0], nonBug[1], nonBug[2], nonBug[3], cid, false);
      if (sc < minBad) minBad = sc;
    }
    return minBad;
  }

  function eval5Score(c0, c1, c2, c3, c4, isLow27, allowBug) {
    if (isLow27) {
      return LOWBALL_CEIL - (allowBug
        ? eval5Low27Raw(c0, c1, c2, c3, c4)
        : eval5NoJoker(c0, c1, c2, c3, c4, false));
    }
    return allowBug
      ? eval5HighWithBug(c0, c1, c2, c3, c4)
      : eval5NoJoker(c0, c1, c2, c3, c4, true);
  }

  function evaluateHand(cards, rules) {
    if (!Array.isArray(cards) || cards.length !== 5) return null;
    const isLow27 = Boolean(rules && rules.gameMode === 'deuce_to_seven');
    const allowBug = Boolean((rules && rules.jokerBug) || cards.some(isJoker));
    const c0 = cards[0], c1 = cards[1], c2 = cards[2], c3 = cards[3], c4 = cards[4];
    const rawHigh = isLow27
      ? (allowBug ? eval5Low27Raw(c0, c1, c2, c3, c4) : eval5NoJoker(c0, c1, c2, c3, c4, false))
      : (allowBug ? eval5HighWithBug(c0, c1, c2, c3, c4) : eval5NoJoker(c0, c1, c2, c3, c4, true));
    const rankScore = isLow27 ? (LOWBALL_CEIL - rawHigh) : rawHigh;
    const rawCat = rawHigh >>> 20;
    const r0 = (rawHigh >>> 16) & 0xf;
    const r1 = (rawHigh >>> 12) & 0xf;
    const r2 = (rawHigh >>> 8) & 0xf;
    const r3 = (rawHigh >>> 4) & 0xf;
    const r4 = rawHigh & 0xf;
    const isRoyal = !isLow27 && rawCat === 8 && r0 === 14;
    const cat = rawCat === 9 ? 10 : (isRoyal ? 9 : rawCat);
    return {
      rankScore,
      rawHighScore: rawHigh,
      rawCat,
      cat,
      catKey: HAND_CAT_KEYS[cat],
      isLow27,
      isRoyal,
      isWheel: !isLow27 && (rawCat === 4 || rawCat === 8) && r0 === 5,
      isLowNuts: isLow27 && rawCat === 0 && r0 === 7 && r1 === 5 && r2 === 4 && r3 === 3 && r4 === 2,
      ranks: [r0, r1, r2, r3, r4],
      lowLabel: isLow27 ? formatLowLabel(rawCat, r0, r1, r2, r3, r4) : null,
      cards: cards.slice()
    };
  }

  function formatLowLabel(rawCat, r0, r1, r2, r3, r4) {
    if (rawCat === 0) {
      if (r0 === 7 && r1 === 5 && r2 === 4 && r3 === 3 && r4 === 2) return '7-5-4-3-2 (#1)';
      return rankLabel(r0) + '-' + rankLabel(r1) + ' Low';
    }
    if (rawCat === 1) return 'Pair ' + rankLabel(r0);
    if (rawCat === 2) return '2-Pair';
    if (rawCat === 3) return 'Trips';
    if (rawCat === 4) return 'Straight!';
    if (rawCat === 5) return 'Flush!';
    if (rawCat === 6) return 'Full House!';
    if (rawCat === 7) return 'Quads!';
    return 'St-Flush!';
  }

  function compareEval(evA, evB) {
    if (!evA && !evB) return 0;
    if (!evA) return -1;
    if (!evB) return 1;
    if (evA.rankScore === evB.rankScore) return 0;
    return evA.rankScore > evB.rankScore ? 1 : -1;
  }

  function compareHands(cardsA, cardsB, rules) {
    return compareEval(evaluateHand(cardsA, rules), evaluateHand(cardsB, rules));
  }

  // Jacks or Better qualification check (JJ+ or better, incl. Two Pair, Trips, etc.)
  function hasJacksOrBetter(cards, rules) {
    if (!Array.isArray(cards) || cards.length !== 5) return false;
    const highRules = Object.assign({}, rules || RULE_PRESETS.jacks_or_better, { gameMode: 'jacks_or_better' });
    const ev = evaluateHand(cards, highRules);
    if (!ev) return false;
    return ev.rawCat >= 2 || (ev.rawCat === 1 && ev.ranks[0] >= 11);
  }

  function handHasAceOrBug(cards) {
    return Array.isArray(cards) && cards.some(c => isJoker(c) || (c >= 0 && c < 52 && (c % 13) === 0));
  }

  function maxDrawAllowed(hand, rules) {
    if (!rules || rules.maxDrawMode !== '3ace') return 5;
    return handHasAceOrBug(hand) ? 4 : 3;
  }

  // Validates a specific discard index list against maxDrawMode (in 3ace mode, discarding 4 requires keeping an Ace or Bug!)
  function validateDiscardIndices(hand, discardIndices, rules) {
    if (!Array.isArray(hand) || hand.length !== 5) return { ok: false, reason: 'invalid_hand' };
    if (!Array.isArray(discardIndices)) return { ok: false, reason: 'invalid_indices' };
    const uniq = [];
    const seen = new Set();
    for (const raw of discardIndices) {
      const idx = Number(raw);
      if (!Number.isInteger(idx) || idx < 0 || idx > 4 || seen.has(idx)) return { ok: false, reason: 'bad_index' };
      seen.add(idx);
      uniq.push(idx);
    }
    const maxD = maxDrawAllowed(hand, rules);
    if (uniq.length > maxD) return { ok: false, reason: rules.maxDrawMode === '3ace' ? 'max3_or_4_with_ace' : 'max5' };
    if (rules.maxDrawMode === '3ace' && uniq.length === 4) {
      const keptIdx = [0, 1, 2, 3, 4].find(i => !seen.has(i));
      const keptCard = hand[keptIdx];
      if (!isJoker(keptCard) && (keptCard % 13) !== 0) {
        return { ok: false, reason: 'must_keep_ace_for_4' };
      }
    }
    return { ok: true, indices: uniq.sort((a, b) => a - b) };
  }

  // Pot & Side-Pot Calculator (supports optional carriedPot from Jacks or Better pass-out!)
  function buildPots(players, carriedPot) {
    const carry = Math.max(0, Math.round(Number(carriedPot) || 0));
    const levels = [...new Set(players.filter(p => p.totalContrib > 0).map(p => p.totalContrib))].sort((a, b) => a - b);
    const rawPots = [];
    let prev = 0;
    for (const lvl of levels) {
      const delta = lvl - prev;
      let contributors = 0;
      const eligible = [];
      for (let i = 0; i < players.length; i++) {
        if (players[i].totalContrib >= lvl) {
          contributors++;
          if (!players[i].folded) eligible.push(i);
        }
      }
      const amount = delta * contributors;
      if (amount > 0) rawPots.push({ amount, eligible, cap: lvl });
      prev = lvl;
    }
    const pots = [];
    for (const rp of rawPots) {
      const key = rp.eligible.join(',');
      const last = pots[pots.length - 1];
      if (last && last.eligibleKey === key) {
        last.amount += rp.amount;
        last.cap = rp.cap;
      } else {
        pots.push({ amount: rp.amount, eligible: rp.eligible.slice(), eligibleKey: key, cap: rp.cap });
      }
    }
    if (carry > 0) {
      if (pots.length > 0) {
        pots[0].amount += carry;
      } else {
        pots.push({ amount: carry, eligible: players.filter(p => !p.folded).map(p => p.seat), eligibleKey: 'carry', cap: 0 });
      }
    }
    return pots.map((p, i) => ({
      name: i === 0 ? 'main' : 'side' + i,
      amount: p.amount,
      eligible: p.eligible
    }));
  }

  function refundUncalledBet(players) {
    const alive = players.map((p, i) => ({ i, p })).filter(x => !x.p.folded && x.p.totalContrib > 0);
    if (!alive.length) return null;
    alive.sort((a, b) => b.p.totalContrib - a.p.totalContrib);
    const top = alive[0];
    let secondContrib = 0;
    for (let i = 0; i < players.length; i++) {
      if (i === top.i) continue;
      if (players[i].totalContrib > secondContrib) secondContrib = players[i].totalContrib;
    }
    if (top.p.totalContrib > secondContrib) {
      const refund = top.p.totalContrib - secondContrib;
      top.p.stack += refund;
      top.p.totalContrib -= refund;
      top.p.streetBet = Math.max(0, top.p.streetBet - refund);
      return { seat: top.i, amount: refund };
    }
    return null;
  }

  function totalPotAmount(players, carriedPot) {
    let sum = Math.max(0, Math.round(Number(carriedPot) || 0));
    for (let i = 0; i < players.length; i++) sum += players[i].totalContrib;
    return sum;
  }

  // Hand-written deep clone (zero JSON.parse/stringify)
  function cloneState(s) {
    return {
      rules: Object.assign({}, s.rules),
      handNumber: s.handNumber,
      btnSeat: s.btnSeat,
      sbSeat: s.sbSeat,
      bbSeat: s.bbSeat,
      sb: s.sb,
      bb: s.bb,
      anteAmt: s.anteAmt,
      carriedPot: s.carriedPot || 0,
      carriedPotNext: s.carriedPotNext || 0,
      openerSeat: s.openerSeat == null ? -1 : s.openerSeat,
      passedOut: Boolean(s.passedOut),
      phase: s.phase,
      turn: s.turn,
      currentBet: s.currentBet,
      lastFullRaiseSize: s.lastFullRaiseSize,
      raiseId: s.raiseId,
      raisesThisPhase: s.raisesThisPhase,
      lastAggressor: s.lastAggressor,
      reshuffleCount: s.reshuffleCount || 0,
      deck: Array.isArray(s.deck) ? s.deck.slice() : [],
      discardPile: Array.isArray(s.discardPile) ? s.discardPile.slice() : [],
      players: s.players.map(p => ({
        seat: p.seat,
        name: p.name,
        isAI: Boolean(p.isAI),
        aiLevel: p.aiLevel,
        stack: p.stack,
        buyIn: p.buyIn,
        startStack: p.startStack,
        initialHand: Array.isArray(p.initialHand) ? p.initialHand.slice() : [],
        hand: Array.isArray(p.hand) ? p.hand.slice() : [],
        discards: Array.isArray(p.discards) ? p.discards.slice() : [],
        drawn: Array.isArray(p.drawn) ? p.drawn.slice() : [],
        drawCount: p.drawCount == null ? null : p.drawCount,
        hasDrawn: Boolean(p.hasDrawn),
        folded: Boolean(p.folded),
        allIn: Boolean(p.allIn),
        streetBet: p.streetBet,
        totalContrib: p.totalContrib,
        actedRaiseId: p.actedRaiseId,
        lastAction: p.lastAction,
        lastActionAmt: p.lastActionAmt,
        revealed: Boolean(p.revealed),
        handsWon: p.handsWon,
        handsPlayed: p.handsPlayed,
        vpipCount: p.vpipCount,
        pfrCount: p.pfrCount,
        vpipThisHand: Boolean(p.vpipThisHand),
        pfrThisHand: Boolean(p.pfrThisHand),
        rebuys: p.rebuys
      })),
      history: s.history.map(h => {
        const item = Object.assign({}, h);
        if (Array.isArray(h.discards)) item.discards = h.discards.slice();
        if (Array.isArray(h.drawn)) item.drawn = h.drawn.slice();
        return item;
      }),
      pots: s.pots.map(pt => ({ name: pt.name, amount: pt.amount, eligible: pt.eligible.slice() })),
      winners: s.winners ? s.winners.map(w => Object.assign({}, w, {
        pots: Array.isArray(w.pots) ? w.pots.slice() : [],
        cards: Array.isArray(w.cards) ? w.cards.slice() : []
      })) : null,
      revealedSeats: Array.isArray(s.revealedSeats) ? s.revealedSeats.slice() : [],
      ended: Boolean(s.ended),
      uncalledRefund: s.uncalledRefund ? Object.assign({}, s.uncalledRefund) : null,
      puzzleId: s.puzzleId || null,
      cryptoProofOk: s.cryptoProofOk == null ? null : Boolean(s.cryptoProofOk),
      rngSeed: s.rngSeed || 1,
      seq: Number.isInteger(s.seq) ? s.seq : 0,
      controllerEpoch: Number.isInteger(s.controllerEpoch) ? s.controllerEpoch : 0,
      processedReqIds: Array.isArray(s.processedReqIds) ? s.processedReqIds.slice(-200) : []
    };
  }

  function shouldIgnoreMeta(state, meta) {
    if (!meta || typeof meta !== 'object') return false;
    if (meta.reqId != null && meta.reqId !== '' && Array.isArray(state.processedReqIds) && state.processedReqIds.includes(String(meta.reqId))) {
      return true;
    }
    if (Number.isInteger(meta.seq) && Number.isInteger(state.seq) && meta.seq < state.seq) {
      return true;
    }
    if (Number.isInteger(meta.controllerEpoch) && Number.isInteger(state.controllerEpoch) && meta.controllerEpoch < state.controllerEpoch) {
      return true;
    }
    return false;
  }

  function stampMeta(next, meta) {
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    if (!Array.isArray(next.processedReqIds)) next.processedReqIds = [];
    if (meta && meta.reqId != null && meta.reqId !== '') {
      next.processedReqIds.push(String(meta.reqId));
      if (next.processedReqIds.length > 200) next.processedReqIds = next.processedReqIds.slice(-200);
    }
  }

  function nextSeatWhere(players, fromSeat, pred) {
    const n = players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromSeat + step) % n;
      if (pred(players[idx], idx)) return idx;
    }
    return -1;
  }

  function createSessionSeats(rules, prevPlayers) {
    const r = normalizeRules(rules);
    const startChips = r.buyInBB * r.bb;
    const seats = [];
    for (let i = 0; i < r.playerCount; i++) {
      const prev = prevPlayers && prevPlayers[i];
      seats.push({
        seat: i,
        name: prev ? prev.name : (i === 0 ? 'You' : 'AI ' + i),
        isAI: prev ? Boolean(prev.isAI) : i !== 0,
        aiLevel: prev ? (prev.aiLevel || 4) : [4, 2, 3, 4, 5, 6][i] || 4,
        stack: prev ? prev.stack : startChips,
        buyIn: prev ? prev.buyIn : startChips,
        handsWon: prev ? (prev.handsWon || 0) : 0,
        handsPlayed: prev ? (prev.handsPlayed || 0) : 0,
        vpipCount: prev ? (prev.vpipCount || 0) : 0,
        pfrCount: prev ? (prev.pfrCount || 0) : 0,
        rebuys: prev ? (prev.rebuys || 0) : 0
      });
    }
    return seats;
  }

  function settleShowdown(state) {
    const players = state.players;
    const alive = players.filter(p => !p.folded).map(p => p.seat);
    state.ended = true;
    state.phase = 'showdown';
    state.turn = -1;

    const refund = refundUncalledBet(players);
    state.uncalledRefund = refund || null;
    if (refund) {
      state.history.push({ phase: 'showdown', seat: refund.seat, action: 'refund', amount: refund.amount });
    }

    const pots = buildPots(players, state.carriedPot);
    state.pots = pots;
    state.carriedPotNext = 0;

    if (alive.length === 1) {
      const winSeat = alive[0];
      const total = pots.reduce((a, b) => a + b.amount, 0);
      players[winSeat].stack += total;
      players[winSeat].handsWon += 1;
      state.winners = [{
        seat: winSeat,
        amount: total,
        pots: pots.map(p => p.name),
        catKey: null,
        lowLabel: null,
        isRoyal: false,
        isLowNuts: false,
        cards: [],
        byFold: true
      }];
      state.revealedSeats = [];
      return state;
    }

    state.revealedSeats = alive.slice();
    for (const s of alive) players[s].revealed = true;

    const evals = new Map();
    for (const s of alive) evals.set(s, evaluateHand(players[s].hand, state.rules));

    const winMap = new Map();
    const n = players.length;

    for (const pot of pots) {
      const elig = pot.eligible.filter(s => !players[s].folded);
      if (!elig.length) continue;
      let bestList = [elig[0]];
      let bestEv = evals.get(elig[0]);
      for (let i = 1; i < elig.length; i++) {
        const s = elig[i];
        const ev = evals.get(s);
        const cmp = compareEval(ev, bestEv);
        if (cmp > 0) { bestEv = ev; bestList = [s]; }
        else if (cmp === 0) bestList.push(s);
      }
      const share = Math.floor(pot.amount / bestList.length);
      let rem = pot.amount - share * bestList.length;
      const oddStart = (state.btnSeat + 1) % n;
      const ordered = bestList.slice().sort((a, b) => ((a - oddStart + n) % n) - ((b - oddStart + n) % n));
      for (const s of ordered) {
        const add = share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        players[s].stack += add;
        const cur = winMap.get(s) || {
          seat: s,
          amount: 0,
          pots: [],
          catKey: bestEv.catKey,
          lowLabel: bestEv.lowLabel,
          isRoyal: bestEv.isRoyal,
          isLowNuts: bestEv.isLowNuts,
          cards: bestEv.cards.slice(),
          byFold: false
        };
        cur.amount += add;
        cur.pots.push(pot.name);
        winMap.set(s, cur);
      }
    }

    const winners = [...winMap.values()].sort((a, b) => b.amount - a.amount);
    for (const w of winners) players[w.seat].handsWon += 1;
    state.winners = winners;
    return state;
  }

  function enterDrawPhase(state) {
    state.phase = 'draw';
    state.currentBet = 0;
    for (const p of state.players) {
      p.streetBet = 0;
      p.actedRaiseId = -1;
      if (!p.folded) {
        p.hasDrawn = false;
        p.drawCount = null;
        if (!p.allIn) p.lastAction = '';
      }
    }
    const first = nextSeatWhere(state.players, state.btnSeat, p => !p.folded && !p.hasDrawn);
    if (first === -1) return enterPostDrawPhase(state);
    state.turn = first;
    return state;
  }

  function enterPostDrawPhase(state) {
    state.phase = 'postdraw';
    state.currentBet = 0;
    state.raisesThisPhase = 0;
    state.raiseId = 0;
    state.lastFullRaiseSize = unitBetOf(state.rules, 'postdraw');
    state.lastAggressor = -1;
    for (const p of state.players) {
      p.streetBet = 0;
      p.actedRaiseId = -1;
    }
    state.pots = buildPots(state.players, state.carriedPot);
    const canAct = state.players.filter(p => !p.folded && !p.allIn && p.stack > 0);
    if (canAct.length <= 1) {
      return settleShowdown(state);
    }
    state.turn = nextSeatWhere(state.players, state.btnSeat, p => !p.folded && !p.allIn && p.stack > 0);
    return state;
  }

  function startHand(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const handNumber = Math.max(1, Number(o.handNumber) || 1);
    const n = rules.playerCount;
    const btnSeat = ((o.btnSeat != null ? Number(o.btnSeat) : (handNumber - 1)) % n + n) % n;
    const sb = rules.sb;
    const bb = rules.bb;
    const anteAmt = rules.anteEnabled ? rules.anteAmt : 0;
    const carriedPot = Math.max(0, Math.round(Number(o.carriedPot) || 0));
    const startChips = rules.buyInBB * bb;
    const rngSeed = o.rngSeed != null ? (o.rngSeed >>> 0) : ((handNumber * 2654435761) >>> 0 || 1);

    const baseSeats = createSessionSeats(rules, o.seats);
    const players = baseSeats.map((bs, i) => {
      let stack = bs.stack;
      let buyIn = bs.buyIn;
      let rebuys = bs.rebuys;
      const autoRebuy = stack <= 0 && (!o.skipAutoRebuySeat0 || i !== 0 || bs.isAI);
      if (autoRebuy) {
        stack = startChips;
        buyIn += startChips;
        rebuys += 1;
      }
      return {
        seat: i,
        name: bs.name,
        isAI: bs.isAI,
        aiLevel: bs.aiLevel,
        stack,
        buyIn,
        startStack: stack,
        initialHand: [],
        hand: [],
        discards: [],
        drawn: [],
        drawCount: null,
        hasDrawn: false,
        folded: stack <= 0,
        allIn: false,
        streetBet: 0,
        totalContrib: 0,
        actedRaiseId: -1,
        lastAction: stack <= 0 ? 'out' : '',
        lastActionAmt: 0,
        revealed: false,
        handsWon: bs.handsWon,
        handsPlayed: bs.handsPlayed + (stack > 0 ? 1 : 0),
        vpipCount: bs.vpipCount,
        pfrCount: bs.pfrCount,
        vpipThisHand: false,
        pfrThisHand: false,
        rebuys
      };
    });

    let deck = o.deck ? o.deck.slice() : shuffleDeck(deckForRules(rules), o.rng);
    const used = new Set();
    if (Array.isArray(o.presetHands)) {
      for (let i = 0; i < n; i++) {
        if (Array.isArray(o.presetHands[i])) {
          const h = o.presetHands[i].slice(0, 5);
          players[i].hand = h;
          players[i].initialHand = h.slice();
          for (const c of h) used.add(c);
        }
      }
      deck = deck.filter(c => !used.has(c));
    }
    for (let i = 0; i < n; i++) {
      if (players[i].folded) continue;
      while (players[i].hand.length < 5 && deck.length > 0) {
        const c = deck.shift();
        players[i].hand.push(c);
      }
      players[i].initialHand = players[i].hand.slice();
    }

    const history = [];
    if (carriedPot > 0) {
      history.push({ phase: 'predraw', seat: -1, action: 'carry', amount: carriedPot });
    }

    // Antes (always in Jacks or Better, optional in Classic / 2-7)
    if (anteAmt > 0) {
      for (let i = 0; i < n; i++) {
        const p = players[i];
        if (p.folded) continue;
        const pay = Math.min(p.stack, anteAmt);
        p.stack -= pay;
        p.totalContrib += pay;
        if (p.stack === 0) p.allIn = true;
        history.push({ phase: 'predraw', seat: i, action: 'ante', amount: pay });
      }
    }

    let sbSeat = -1;
    let bbSeat = -1;
    let currentBet = 0;
    let turn = -1;

    if (rules.gameMode === 'jacks_or_better') {
      // No blinds: first active seat clockwise after BTN acts first
      turn = nextSeatWhere(players, btnSeat, p => !p.folded && !p.allIn && p.stack > 0);
    } else {
      // Exact WSOP Blinds (Heads-Up: BTN posts SB & acts FIRST predraw!)
      const activeSeats = players.filter(p => !p.folded).length;
      if (activeSeats === 2) {
        sbSeat = !players[btnSeat].folded ? btnSeat : nextSeatWhere(players, btnSeat, p => !p.folded);
        bbSeat = nextSeatWhere(players, sbSeat, p => !p.folded);
      } else {
        sbSeat = nextSeatWhere(players, btnSeat, p => !p.folded);
        bbSeat = nextSeatWhere(players, sbSeat, p => !p.folded);
      }
      if (sbSeat >= 0) {
        const sp = players[sbSeat];
        const pay = Math.min(sp.stack, sb);
        sp.stack -= pay; sp.streetBet += pay; sp.totalContrib += pay;
        if (sp.stack === 0) sp.allIn = true;
        sp.lastAction = 'sb'; sp.lastActionAmt = pay;
        history.push({ phase: 'predraw', seat: sbSeat, action: 'sb', amount: pay });
        if (pay > currentBet) currentBet = pay;
      }
      if (bbSeat >= 0) {
        const bp = players[bbSeat];
        const pay = Math.min(bp.stack, bb);
        bp.stack -= pay; bp.streetBet += pay; bp.totalContrib += pay;
        if (bp.stack === 0) bp.allIn = true;
        bp.lastAction = 'bb'; bp.lastActionAmt = pay;
        history.push({ phase: 'predraw', seat: bbSeat, action: 'bb', amount: pay });
        if (pay > currentBet) currentBet = pay;
      }
      turn = activeSeats === 2
        ? (!players[sbSeat].allIn && players[sbSeat].stack > 0 ? sbSeat : nextSeatWhere(players, sbSeat, p => !p.folded && !p.allIn && p.stack > 0))
        : nextSeatWhere(players, bbSeat >= 0 ? bbSeat : btnSeat, p => !p.folded && !p.allIn && p.stack > 0);
    }

    const state = {
      rules,
      handNumber,
      btnSeat,
      sbSeat,
      bbSeat,
      sb,
      bb,
      anteAmt,
      carriedPot,
      carriedPotNext: 0,
      openerSeat: -1,
      passedOut: false,
      phase: 'predraw',
      turn,
      currentBet,
      lastFullRaiseSize: unitBetOf(rules, 'predraw'),
      raiseId: 0,
      raisesThisPhase: 0,
      lastAggressor: -1,
      reshuffleCount: 0,
      deck,
      discardPile: [],
      players,
      history,
      pots: buildPots(players, carriedPot),
      winners: null,
      revealedSeats: [],
      ended: false,
      uncalledRefund: null,
      puzzleId: o.puzzleId || null,
      cryptoProofOk: o.cryptoProofOk == null ? null : Boolean(o.cryptoProofOk),
      rngSeed,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };

    const canAct = players.filter(p => !p.folded && !p.allIn && p.stack > 0);
    if (canAct.length <= 1) {
      const alive = players.filter(p => !p.folded);
      if (alive.length <= 1) return settleShowdown(state);
      return enterDrawPhase(state);
    }
    return state;
  }

  function legalActions(state, seat) {
    const empty = {
      phase: state ? state.phase : '',
      canFold: false, canCheck: false, canCall: false, canBet: false, canRaise: false, canAllIn: false,
      canDraw: false, maxDraw: 0, mustKeepAceFor4: false,
      mustHaveJacksToOpen: false, canOpen: true,
      callAmt: 0, minTo: 0, maxTo: 0, allInTo: 0, thirdPotTo: 0, halfPotTo: 0, potRaiseTo: 0,
      isPotLimit: false, isFixedLimit: false
    };
    if (!state || state.ended || state.turn !== seat) return empty;
    const p = state.players[seat];
    if (!p || p.folded) return empty;

    if (state.phase === 'draw') {
      const maxDraw = maxDrawAllowed(p.hand, state.rules);
      return Object.assign({}, empty, {
        phase: 'draw',
        canDraw: true,
        maxDraw,
        mustKeepAceFor4: state.rules.maxDrawMode === '3ace' && maxDraw === 4
      });
    }

    if (p.allIn || p.stack <= 0) return empty;
    const rules = state.rules;
    const unit = unitBetOf(rules, state.phase);
    const pot = totalPotAmount(state.players, state.carriedPot);
    const callAmt = Math.max(0, Math.min(p.stack, state.currentBet - p.streetBet));
    const allInTo = p.streetBet + p.stack;
    const canCheck = callAmt === 0;
    const canFold = callAmt > 0;
    const canCall = callAmt > 0;
    const isPotLimit = rules.limitType === 'pot';
    const isFixedLimit = rules.limitType === 'fixed';

    // Jacks or Better opener qualification pre-draw
    const isJoBUnopened = rules.gameMode === 'jacks_or_better' && state.phase === 'predraw' && state.openerSeat < 0 && state.currentBet === 0;
    const canOpen = !isJoBUnopened || hasJacksOrBetter(p.hand, rules);

    const alreadyActedOnRaise = p.actedRaiseId === state.raiseId;
    const maxCapHit = isFixedLimit && state.raisesThisPhase >= rules.limitCap;

    let minTo = 0;
    let maxTo = 0;
    let canBet = false;
    let canRaise = false;
    let canAllIn = false;

    if (!alreadyActedOnRaise && !maxCapHit && allInTo > state.currentBet) {
      if (state.currentBet === 0) {
        if (canOpen) {
          canBet = true;
          minTo = Math.min(allInTo, unit);
        }
      } else {
        canRaise = true;
        minTo = Math.min(allInTo, state.currentBet + Math.max(unit, state.lastFullRaiseSize));
      }

      if (canBet || canRaise) {
        if (isFixedLimit) {
          maxTo = minTo;
        } else if (isPotLimit) {
          const potLimitMax = state.currentBet + (pot + callAmt);
          maxTo = Math.min(allInTo, Math.max(minTo, potLimitMax));
        } else {
          maxTo = allInTo;
        }
        canAllIn = allInTo <= maxTo;
      }
    }

    const potAfterCall = pot + callAmt;
    const clampPreset = target => {
      if (!canBet && !canRaise) return 0;
      const v = Math.round(target);
      return Math.max(minTo, Math.min(maxTo, v));
    };

    return {
      phase: state.phase,
      canFold,
      canCheck,
      canCall,
      canBet,
      canRaise,
      canAllIn: canAllIn || (callAmt > 0 && p.stack <= state.currentBet - p.streetBet),
      canDraw: false,
      maxDraw: 0,
      mustKeepAceFor4: false,
      mustHaveJacksToOpen: isJoBUnopened,
      canOpen,
      callAmt,
      minTo,
      maxTo,
      allInTo,
      thirdPotTo: clampPreset(state.currentBet + potAfterCall * 0.33),
      halfPotTo: clampPreset(state.currentBet + potAfterCall * 0.5),
      potRaiseTo: clampPreset(state.currentBet + potAfterCall),
      isPotLimit,
      isFixedLimit
    };
  }

  // Draw cards replacement with strict rule: if deck runs short, reshuffle earlier players' discards
  // EXCLUDING the current player's just-discarded cards!
  function applyDraw(state, seat, discardIndices, meta) {
    if (!state) throw new Error('Invalid state');
    if (shouldIgnoreMeta(state, meta)) return state;
    if (state.ended) throw new Error('Hand already ended');
    if (state.phase !== 'draw') throw new Error('Not in draw phase');
    if (!Number.isInteger(seat) || state.turn !== seat) throw new Error('Not seat ' + seat + ' turn');

    const next = cloneState(state);
    const p = next.players[seat];
    const check = validateDiscardIndices(p.hand, discardIndices || [], next.rules);
    if (!check.ok) throw new Error('Invalid draw: ' + check.reason);

    const dropIdx = check.indices;
    const dropSet = new Set(dropIdx);
    const kept = [];
    const discarded = [];
    for (let i = 0; i < p.hand.length; i++) {
      if (dropSet.has(i)) discarded.push(p.hand[i]);
      else kept.push(p.hand[i]);
    }

    // Refill deck from PREVIOUS players' discardPile BEFORE adding current player's discarded cards!
    const need = discarded.length;
    if (next.deck.length < need && next.discardPile.length > 0) {
      const rng = makeRng((next.rngSeed ^ (next.handNumber * 7919) ^ ((seat + 1) * 104729) ^ ((next.reshuffleCount + 1) * 31)) >>> 0);
      const recycled = shuffleDeck(next.discardPile, rng);
      next.deck = next.deck.concat(recycled);
      next.discardPile = [];
      next.reshuffleCount += 1;
    }

    const drawn = [];
    for (let i = 0; i < need; i++) {
      if (next.deck.length === 0) throw new Error('Deck exhausted during draw');
      drawn.push(next.deck.shift());
    }

    // NOW push current player's discarded cards into discardPile (unavailable to self!)
    for (const dc of discarded) next.discardPile.push(dc);

    p.hand = kept.concat(drawn);
    p.discards = discarded.slice();
    p.drawn = drawn.slice();
    p.drawCount = need;
    p.hasDrawn = true;
    p.lastAction = need === 0 ? 'pat' : 'draw';
    p.lastActionAmt = need;
    next.history.push({ phase: 'draw', seat, action: need === 0 ? 'pat' : 'draw', amount: need, discards: discarded.slice(), drawn: drawn.slice() });
    stampMeta(next, meta);

    const nextSeat = nextSeatWhere(next.players, seat, pl => !pl.folded && !pl.hasDrawn);
    if (nextSeat === -1) return enterPostDrawPhase(next);
    next.turn = nextSeat;
    return next;
  }

  function applyAction(state, seat, action, rawAmount, meta) {
    if (!state) throw new Error('Invalid state');
    if (shouldIgnoreMeta(state, meta)) return state;
    if (state.ended) throw new Error('Hand already ended');
    if (!Number.isInteger(seat) || state.turn !== seat) throw new Error('Not seat ' + seat + ' turn');
    const act = String(action || '').toLowerCase();
    if (state.phase === 'draw') {
      if (act === 'draw' || act === 'pat' || act === 'stand_pat') {
        const list = act === 'draw' ? (Array.isArray(rawAmount) ? rawAmount : []) : [];
        return applyDraw(state, seat, list, meta);
      }
      throw new Error('Only draw/pat allowed during draw phase');
    }

    const next = cloneState(state);
    const p = next.players[seat];
    const leg = legalActions(next, seat);

    if (act === 'fold') {
      if (!leg.canFold) throw new Error('Cannot fold when checking is free');
      p.folded = true;
      p.lastAction = 'fold';
      p.lastActionAmt = 0;
      p.actedRaiseId = next.raiseId;
      next.history.push({ phase: next.phase, seat, action: 'fold', amount: 0 });
    } else if (act === 'check') {
      if (!leg.canCheck) throw new Error('Cannot check facing a bet');
      p.lastAction = 'check';
      p.lastActionAmt = 0;
      p.actedRaiseId = next.raiseId;
      next.history.push({ phase: next.phase, seat, action: 'check', amount: 0 });
    } else if (act === 'call') {
      if (!leg.canCall) throw new Error('Nothing to call');
      const pay = leg.callAmt;
      p.stack -= pay;
      p.streetBet += pay;
      p.totalContrib += pay;
      if (p.stack === 0) p.allIn = true;
      p.lastAction = p.allIn ? 'allin' : 'call';
      p.lastActionAmt = pay;
      p.actedRaiseId = next.raiseId;
      if (next.phase === 'predraw' && !p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount++; }
      next.history.push({ phase: next.phase, seat, action: p.allIn ? 'allin' : 'call', amount: pay });
    } else if (act === 'bet' || act === 'raise' || act === 'allin') {
      const isAllInCall = act === 'allin' && !leg.canBet && !leg.canRaise && leg.canCall;
      if (isAllInCall) {
        const pay = leg.callAmt;
        p.stack -= pay; p.streetBet += pay; p.totalContrib += pay; p.allIn = true;
        p.lastAction = 'allin'; p.lastActionAmt = pay; p.actedRaiseId = next.raiseId;
        if (next.phase === 'predraw' && !p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount++; }
        next.history.push({ phase: next.phase, seat, action: 'allin', amount: pay });
      } else {
        if (!leg.canBet && !leg.canRaise) {
          throw new Error(leg.mustHaveJacksToOpen && !leg.canOpen ? 'Need Jacks or better to open' : 'Raising is closed or capped');
        }
        const isBadNum = rawAmount === null || rawAmount === '' || typeof rawAmount === 'boolean';
        let targetTo = act === 'allin' ? Math.min(leg.allInTo, leg.maxTo) : (isBadNum ? NaN : Math.round(Number(rawAmount)));
        if (!Number.isFinite(targetTo) || targetTo < leg.minTo || targetTo > leg.maxTo) {
          if (act === 'bet' || act === 'raise') throw new Error('Invalid bet/raise amount: ' + targetTo + ' (range ' + leg.minTo + '..' + leg.maxTo + ')');
          targetTo = leg.maxTo;
        }
        const pay = targetTo - p.streetBet;
        if (pay <= 0 || pay > p.stack) throw new Error('Insufficient chips for target ' + targetTo);

        const prevBet = next.currentBet;
        const unit = unitBetOf(next.rules, next.phase);
        const raiseInc = targetTo - prevBet;
        const isFullRaise = prevBet === 0 ? (targetTo >= unit) : (raiseInc >= Math.max(unit, next.lastFullRaiseSize));

        p.stack -= pay;
        p.streetBet = targetTo;
        p.totalContrib += pay;
        if (p.stack === 0) p.allIn = true;
        next.currentBet = targetTo;
        if (prevBet === 0 && next.phase === 'predraw' && next.rules.gameMode === 'jacks_or_better' && next.openerSeat < 0) {
          next.openerSeat = seat;
        }
        if (isFullRaise) {
          next.lastFullRaiseSize = prevBet === 0 ? targetTo : raiseInc;
          next.raiseId += 1;
          next.raisesThisPhase += 1;
          next.lastAggressor = seat;
        }
        p.actedRaiseId = next.raiseId;
        const label = p.allIn ? 'allin' : (prevBet === 0 ? 'bet' : 'raise');
        p.lastAction = label;
        p.lastActionAmt = targetTo;
        if (next.phase === 'predraw') {
          if (!p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount++; }
          if (!p.pfrThisHand) { p.pfrThisHand = true; p.pfrCount++; }
        }
        next.history.push({ phase: next.phase, seat, action: label, amount: targetTo, added: pay, fullRaise: isFullRaise });
      }
    } else {
      throw new Error('Unknown action: ' + action);
    }

    stampMeta(next, meta);
    next.pots = buildPots(next.players, next.carriedPot);
    const alive = next.players.filter(pl => !pl.folded);
    if (alive.length <= 1) return settleShowdown(next);

    const canAct = next.players.filter(pl => !pl.folded && !pl.allIn && pl.stack > 0);
    const allMatched = canAct.every(pl => pl.actedRaiseId === next.raiseId && pl.streetBet === next.currentBet);
    if (allMatched || canAct.length === 0) {
      if (next.phase === 'predraw') {
        // Jacks or Better: if EVERYONE checked with no opener, carry the pot over & redeal!
        if (next.rules.gameMode === 'jacks_or_better' && next.openerSeat < 0 && next.currentBet === 0) {
          next.ended = true;
          next.passedOut = true;
          next.turn = -1;
          next.carriedPotNext = totalPotAmount(next.players, next.carriedPot);
          next.winners = [];
          next.history.push({ phase: 'predraw', seat: -1, action: 'pass_out', amount: next.carriedPotNext });
          return next;
        }
        return enterDrawPhase(next);
      }
      return settleShowdown(next);
    }

    let nxt = nextSeatWhere(next.players, seat, pl => !pl.folded && !pl.allIn && pl.stack > 0 && (pl.actedRaiseId !== next.raiseId || pl.streetBet !== next.currentBet));
    if (nxt === -1) {
      if (next.phase === 'predraw') return enterDrawPhase(next);
      return settleShowdown(next);
    }
    next.turn = nxt;
    return next;
  }

  // Strict zero-peek visibleState (NEVER leaks hidden opponent hands, discards, deck or discardPile!)
  // Publicly exposes each player's drawCount (crucial Five-Card Draw information!).
  function visibleState(state, viewerSeat) {
    const revealAll = state.ended && Array.isArray(state.revealedSeats) && state.revealedSeats.length > 0;
    const revSet = new Set(revealAll ? state.revealedSeats : []);
    const players = state.players.map((p, idx) => {
      const showHand = idx === viewerSeat || revSet.has(idx) || p.revealed;
      return {
        seat: p.seat,
        name: p.name,
        isAI: Boolean(p.isAI),
        aiLevel: p.aiLevel,
        stack: p.stack,
        buyIn: p.buyIn,
        startStack: p.startStack,
        initialHand: idx === viewerSeat && Array.isArray(p.initialHand) ? p.initialHand.slice() : [],
        hand: showHand && Array.isArray(p.hand) ? p.hand.slice() : [],
        handCount: Array.isArray(p.hand) ? p.hand.length : 0,
        discards: idx === viewerSeat && Array.isArray(p.discards) ? p.discards.slice() : [],
        drawn: idx === viewerSeat && Array.isArray(p.drawn) ? p.drawn.slice() : [],
        drawCount: p.drawCount == null ? null : p.drawCount,
        hasDrawn: Boolean(p.hasDrawn),
        folded: Boolean(p.folded),
        allIn: Boolean(p.allIn),
        streetBet: p.streetBet,
        totalContrib: p.totalContrib,
        actedRaiseId: p.actedRaiseId,
        lastAction: p.lastAction,
        lastActionAmt: p.lastActionAmt,
        revealed: showHand,
        handsWon: p.handsWon,
        handsPlayed: p.handsPlayed,
        vpipCount: p.vpipCount,
        pfrCount: p.pfrCount
      };
    });

    // Redact private discarded/drawn card IDs from history for other seats
    const safeHistory = state.history.map(h => {
      const clone = { phase: h.phase, seat: h.seat, action: h.action, amount: h.amount };
      if (h.seat === viewerSeat && Array.isArray(h.discards)) clone.discards = h.discards.slice();
      if (h.seat === viewerSeat && Array.isArray(h.drawn)) clone.drawn = h.drawn.slice();
      return clone;
    });

    return {
      rules: Object.assign({}, state.rules),
      handNumber: state.handNumber,
      btnSeat: state.btnSeat,
      sbSeat: state.sbSeat,
      bbSeat: state.bbSeat,
      sb: state.sb,
      bb: state.bb,
      anteAmt: state.anteAmt,
      carriedPot: state.carriedPot || 0,
      carriedPotNext: state.carriedPotNext || 0,
      openerSeat: state.openerSeat == null ? -1 : state.openerSeat,
      passedOut: Boolean(state.passedOut),
      phase: state.phase,
      turn: state.turn,
      currentBet: state.currentBet,
      lastFullRaiseSize: state.lastFullRaiseSize,
      raiseId: state.raiseId,
      raisesThisPhase: state.raisesThisPhase,
      lastAggressor: state.lastAggressor,
      reshuffleCount: state.reshuffleCount || 0,
      pot: totalPotAmount(state.players, state.carriedPot),
      pots: state.pots.map(pt => ({ name: pt.name, amount: pt.amount, eligible: pt.eligible.slice() })),
      deck: [],        // Strictly hidden!
      discardPile: [], // Strictly hidden!
      deckCount: Array.isArray(state.deck) ? state.deck.length : 0,
      discardCount: Array.isArray(state.discardPile) ? state.discardPile.length : 0,
      viewerSeat,
      players,
      history: safeHistory,
      winners: state.winners ? state.winners.map(w => Object.assign({}, w)) : null,
      revealedSeats: Array.isArray(state.revealedSeats) ? state.revealedSeats.slice() : [],
      ended: Boolean(state.ended),
      uncalledRefund: state.uncalledRefund ? Object.assign({}, state.uncalledRefund) : null,
      puzzleId: state.puzzleId || null,
      legal: viewerSeat === state.turn && !state.ended ? legalActions(state, viewerSeat) : null,
      cryptoProofOk: state.cryptoProofOk,
      seq: Number.isInteger(state.seq) ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0
    };
  }

  // ---- DRAW5-RECORD v1 Export & Lossless Paste-Restore ----
  function exportRecord(state) {
    const lines = [
      'DRAW5-RECORD v1',
      'RULES: ' + encodeRulesParam(state.rules),
      'HAND: ' + state.handNumber,
      'BTN: ' + state.btnSeat,
      'CARRIED: ' + (state.carriedPot || 0),
      'SEED: ' + (state.rngSeed || 1),
      'NAMES: ' + JSON.stringify(state.players.map(p => p.name)),
      'STACKS: ' + state.players.map(p => p.startStack).join(','),
      'INIT_HANDS: ' + state.players.map(p => (p.initialHand || []).map(cardCode).join(',')).join('|')
    ];
    // Reconstruct the draw-time deck stream so replaying draws yields exact identical hands!
    const drawnStream = [];
    for (const h of state.history) {
      if (h.action === 'draw' && Array.isArray(h.drawn)) drawnStream.push(...h.drawn);
    }
    const deckTail = (state.deck || []).slice();
    const combinedDeck = drawnStream.concat(deckTail);
    lines.push('DECK: ' + combinedDeck.map(cardCode).join(','));

    if (state.puzzleId) {
      lines.push('PUZZLE: ' + state.puzzleId);
      lines.push('SNAP: ' + JSON.stringify({
        phase: state.phase,
        turn: state.turn,
        currentBet: state.currentBet,
        openerSeat: state.openerSeat,
        ended: state.ended,
        revealedSeats: state.revealedSeats || [],
        curHands: state.players.map(p => (p.hand || []).map(cardCode)),
        discards: state.players.map(p => (p.discards || []).map(cardCode)),
        drawn: state.players.map(p => (p.drawn || []).map(cardCode)),
        drawCounts: state.players.map(p => p.drawCount),
        stacksEnd: state.players.map(p => p.stack),
        contribs: state.players.map(p => p.totalContrib),
        bets: state.players.map(p => p.streetBet),
        folded: state.players.map(p => Boolean(p.folded)),
        allIn: state.players.map(p => Boolean(p.allIn)),
        lastActions: state.players.map(p => p.lastAction || ''),
        lastActionAmts: state.players.map(p => p.lastActionAmt || 0),
        winners: state.winners || null
      }));
    }

    const acts = [];
    for (const h of state.history) {
      if (['sb', 'bb', 'ante', 'carry', 'refund', 'pass_out'].includes(h.action)) continue;
      if (h.action === 'pat') {
        acts.push('draw:S' + h.seat + ':pat');
      } else if (h.action === 'draw') {
        acts.push('draw:S' + h.seat + ':draw:' + (h.discards || []).map(cardCode).join(','));
      } else {
        const amtPart = (h.action === 'bet' || h.action === 'raise' || h.action === 'allin') ? (':' + h.amount) : '';
        acts.push(h.phase + ':S' + h.seat + ':' + h.action + amtPart);
      }
    }
    lines.push('ACTIONS: ' + acts.join(' '));
    return lines.join('\n');
  }

  function importRecord(text) {
    if (typeof text !== 'string') throw new Error('Empty record');
    const lines = text.replaceAll('\r\n', '\n').split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length || !lines[0].startsWith('DRAW5-RECORD v1')) {
      throw new Error('Header must be DRAW5-RECORD v1');
    }
    const kv = {};
    for (let i = 1; i < lines.length; i++) {
      const colon = lines[i].indexOf(':');
      if (colon === -1) continue;
      kv[lines[i].slice(0, colon).trim().toUpperCase()] = lines[i].slice(colon + 1).trim();
    }
    const rules = decodeRulesParam(kv.RULES || '');
    const handNumber = Math.max(1, Number(kv.HAND) || 1);
    const btnSeat = Number(kv.BTN) || 0;
    const carriedPot = Math.max(0, Number(kv.CARRIED) || 0);
    const rngSeed = Math.max(1, Number(kv.SEED) || 1);
    let names = [];
    if (kv.NAMES) { try { names = JSON.parse(kv.NAMES); } catch { names = []; } }
    const stacks = (kv.STACKS || '').split(',').map(x => Number(x)).filter(x => Number.isFinite(x) && x > 0);
    const initParts = (kv.INIT_HANDS || '').split('|');
    const presetHands = [];
    const used = new Set();
    for (let s = 0; s < rules.playerCount; s++) {
      const hList = (initParts[s] || '').split(',').map(parseCard).filter(c => c >= 0);
      presetHands[s] = hList.slice(0, 5);
      for (const c of presetHands[s]) used.add(c);
    }
    // Preserve exact draw stream order (may legally include recycled cards after reshuffle!)
    const rawDeck = (kv.DECK || '').split(',').map(parseCard).filter(c => c >= 0);
    const seats = [];
    for (let i = 0; i < rules.playerCount; i++) {
      const st = stacks[i] || (rules.buyInBB * rules.bb);
      seats.push({
        seat: i,
        name: (Array.isArray(names) && names[i]) ? String(names[i]).slice(0, 18) : (i === 0 ? 'You' : 'AI ' + i),
        isAI: i !== 0,
        aiLevel: [4, 2, 3, 4, 5, 6][i] || 4,
        stack: st,
        buyIn: st
      });
    }
    if (kv.PUZZLE && kv.SNAP && PUZZLES.some(p => p.id === kv.PUZZLE)) {
      let snap = null;
      try { snap = JSON.parse(kv.SNAP); } catch { snap = null; }
      if (!snap || typeof snap !== 'object') throw new Error('Corrupt puzzle snapshot JSON');
      const base = loadPuzzleState(kv.PUZZLE);
      base.phase = snap.phase || base.phase;
      base.turn = snap.turn != null ? snap.turn : base.turn;
      base.currentBet = snap.currentBet || 0;
      base.openerSeat = snap.openerSeat != null ? snap.openerSeat : -1;
      base.ended = Boolean(snap.ended);
      base.revealedSeats = Array.isArray(snap.revealedSeats) ? snap.revealedSeats.slice() : [];
      base.winners = snap.winners || null;
      base.players.forEach((pl, idx) => {
        if (Array.isArray(snap.curHands?.[idx])) pl.hand = snap.curHands[idx].map(parseCard).filter(c => c >= 0);
        if (Array.isArray(snap.discards?.[idx])) pl.discards = snap.discards[idx].map(parseCard).filter(c => c >= 0);
        if (Array.isArray(snap.drawn?.[idx])) pl.drawn = snap.drawn[idx].map(parseCard).filter(c => c >= 0);
        if (Array.isArray(snap.drawCounts)) pl.drawCount = snap.drawCounts[idx];
        if (Array.isArray(snap.stacksEnd)) pl.stack = snap.stacksEnd[idx];
        if (Array.isArray(snap.contribs)) pl.totalContrib = snap.contribs[idx];
        if (Array.isArray(snap.bets)) pl.streetBet = snap.bets[idx];
        if (Array.isArray(snap.folded)) pl.folded = Boolean(snap.folded[idx]);
        if (Array.isArray(snap.allIn)) pl.allIn = Boolean(snap.allIn[idx]);
        if (Array.isArray(snap.lastActions)) pl.lastAction = snap.lastActions[idx];
        if (Array.isArray(snap.lastActionAmts)) pl.lastActionAmt = snap.lastActionAmts[idx];
        pl.hasDrawn = pl.drawCount !== null;
        pl.revealed = base.revealedSeats.includes(idx);
      });
      base.pots = buildPots(base.players, base.carriedPot);
      return base;
    }

    let state = startHand({
      rules, handNumber, btnSeat, carriedPot, rngSeed, seats, presetHands,
      deck: rawDeck.length ? rawDeck : deckForRules(rules).filter(c => !used.has(c))
    });

    const actTokens = (kv.ACTIONS || '').split(/\s+/).filter(Boolean);
    for (const tok of actTokens) {
      if (state.ended) break;
      const parts = tok.split(':');
      if (parts.length < 3) continue;
      const sIdx = Number(parts[1].replace(/^S/i, ''));
      const act = parts[2].toLowerCase();
      if (!Number.isInteger(sIdx) || sIdx !== state.turn) continue;
      if (act === 'pat') {
        state = applyDraw(state, sIdx, []);
      } else if (act === 'draw') {
        const dropCodes = (parts[3] || '').split(',').map(parseCard).filter(c => c >= 0);
        const pHand = state.players[sIdx].hand;
        const dropIdx = [];
        for (const dc of dropCodes) {
          const found = pHand.findIndex((c, idx) => c === dc && !dropIdx.includes(idx));
          if (found >= 0) dropIdx.push(found);
        }
        state = applyDraw(state, sIdx, dropIdx);
      } else {
        const amt = parts[3] != null ? Number(parts[3]) : undefined;
        state = applyAction(state, sIdx, act, amt);
      }
    }
    return state;
  }

  // ---- 10 Classic Five-Card Draw Puzzles (ALL unique cards verified in Gate 2!) ----
  const PUZZLES = [
    {
      id: 'p1-pair-keep',
      titleKey: 'pz1Title', descKey: 'pz1Desc', hintKey: 'pz1Hint',
      rules: Object.assign({}, RULE_PRESETS.classic, { playerCount: 2, limitType: 'pot' }),
      hands: [['SA', 'HA', 'C9', 'D5', 'H2'], ['SK', 'DK', 'CQ', 'S7', 'D3']],
      phase: 'draw', turn: 0, btnSeat: 0, pot: 120, drawCounts: [null, 3]
    },
    {
      id: 'p2-sf-break-pair',
      titleKey: 'pz2Title', descKey: 'pz2Desc', hintKey: 'pz2Hint',
      rules: Object.assign({}, RULE_PRESETS.classic, { playerCount: 2, limitType: 'pot' }),
      hands: [['H8', 'H9', 'H10', 'HJ', 'S8'], ['SA', 'DA', 'CK', 'DQ', 'S3']],
      phase: 'draw', turn: 0, btnSeat: 0, pot: 180, drawCounts: [null, 1]
    },
    {
      id: 'p3-royal-break-aces',
      titleKey: 'pz3Title', descKey: 'pz3Desc', hintKey: 'pz3Hint',
      rules: Object.assign({}, RULE_PRESETS.jacks_or_better, { playerCount: 2, limitType: 'fixed', maxDrawMode: '5' }),
      hands: [['SA', 'SK', 'SQ', 'SJ', 'DA'], ['H9', 'C9', 'D7', 'S4', 'C2']],
      phase: 'draw', turn: 0, btnSeat: 0, pot: 160, openerSeat: 0, drawCounts: [null, 3]
    },
    {
      id: 'p4-trips-draw2-vs-1',
      titleKey: 'pz4Title', descKey: 'pz4Desc', hintKey: 'pz4Hint',
      rules: Object.assign({}, RULE_PRESETS.classic, { playerCount: 3, limitType: 'pot' }),
      hands: [['CK', 'DK', 'HK', 'S7', 'C2'], ['SA', 'HA', 'D9', 'C8', 'S4'], ['SQ', 'DQ', 'HJ', 'S10', 'D6']],
      phase: 'draw', turn: 0, btnSeat: 1, pot: 240, drawCounts: [null, 3, 2]
    },
    {
      id: 'p5-stand-pat-threat',
      titleKey: 'pz5Title', descKey: 'pz5Desc', hintKey: 'pz5Hint',
      rules: Object.assign({}, RULE_PRESETS.classic, { playerCount: 2, limitType: 'no' }),
      hands: [['SA', 'DA', 'SK', 'HK', 'C7'], ['C10', 'D9', 'H8', 'S7', 'C6']],
      phase: 'postdraw', turn: 0, btnSeat: 0, currentBet: 200, pot: 400, drawCounts: [1, 0],
      bets: [0, 200], contribs: [100, 300], lastActions: ['draw', 'bet']
    },
    {
      id: 'p6-snow-bluff',
      titleKey: 'pz6Title', descKey: 'pz6Desc', hintKey: 'pz6Hint',
      rules: Object.assign({}, RULE_PRESETS.classic, { playerCount: 2, limitType: 'no' }),
      hands: [['S7', 'H5', 'D4', 'C3', 'H2'], ['SA', 'DA', 'H10', 'D8', 'C6']],
      phase: 'postdraw', turn: 0, btnSeat: 1, currentBet: 0, pot: 180, drawCounts: [0, 3],
      bets: [0, 0], contribs: [90, 90], lastActions: ['pat', 'check']
    },
    {
      id: 'p7-jacks-open',
      titleKey: 'pz7Title', descKey: 'pz7Desc', hintKey: 'pz7Hint',
      rules: Object.assign({}, RULE_PRESETS.jacks_or_better, { playerCount: 4, limitType: 'fixed' }),
      hands: [['HJ', 'CJ', 'S9', 'D6', 'C3'], ['HK', 'D10', 'S8', 'C4', 'D2'], ['HA', 'CQ', 'S5', 'D3', 'H2'], ['SQ', 'D9', 'C7', 'H5', 'S4']],
      phase: 'predraw', turn: 0, btnSeat: 3, currentBet: 0, pot: 40, openerSeat: -1, drawCounts: [null, null, null, null]
    },
    {
      id: 'p8-lowball-pat-8',
      titleKey: 'pz8Title', descKey: 'pz8Desc', hintKey: 'pz8Hint',
      rules: Object.assign({}, RULE_PRESETS.deuce_to_seven, { playerCount: 2, limitType: 'no' }),
      hands: [['S8', 'H6', 'D4', 'C3', 'H2'], ['S9', 'C7', 'D5', 'H3', 'C2']],
      phase: 'draw', turn: 0, btnSeat: 0, pot: 140, drawCounts: [null, 1]
    },
    {
      id: 'p9-lowball-wheel-draw',
      titleKey: 'pz9Title', descKey: 'pz9Desc', hintKey: 'pz9Hint',
      rules: Object.assign({}, RULE_PRESETS.deuce_to_seven, { playerCount: 2, limitType: 'no' }),
      hands: [['SA', 'H7', 'D5', 'C4', 'S2'], ['SK', 'HQ', 'D9', 'C8', 'S6']],
      phase: 'draw', turn: 0, btnSeat: 0, pot: 120, drawCounts: [null, 1]
    },
    {
      id: 'p10-joker-bug-five',
      titleKey: 'pz10Title', descKey: 'pz10Desc', hintKey: 'pz10Hint',
      rules: Object.assign({}, RULE_PRESETS.classic, { playerCount: 2, limitType: 'no', jokerBug: true }),
      hands: [['SA', 'DA', 'HA', 'CA', 'JR'], ['SK', 'SQ', 'SJ', 'S10', 'S9']],
      phase: 'postdraw', turn: 0, btnSeat: 1, currentBet: 200, pot: 500, drawCounts: [0, 0],
      bets: [0, 200], contribs: [150, 350], lastActions: ['pat', 'bet']
    }
  ];

  function loadPuzzleState(puzzleId) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) throw new Error('Unknown puzzle: ' + puzzleId);
    const rules = normalizeRules(pz.rules);
    const used = new Set();
    const hands = pz.hands.map(arr => arr.map(c => { const id = parseCard(c); used.add(id); return id; }));
    const deck = deckForRules(rules).filter(c => !used.has(c));
    const buyIn = rules.buyInBB * rules.bb;

    const players = [];
    for (let i = 0; i < rules.playerCount; i++) {
      const contrib = pz.contribs ? (pz.contribs[i] || 0) : Math.floor(pz.pot / rules.playerCount);
      const sbBet = pz.bets ? (pz.bets[i] || 0) : 0;
      const dc = pz.drawCounts ? pz.drawCounts[i] : null;
      players.push({
        seat: i,
        name: i === 0 ? 'You' : 'AI ' + i,
        isAI: i !== 0,
        aiLevel: [6, 5, 4, 4, 5, 5][i] || 5,
        stack: Math.max(200, buyIn - contrib),
        buyIn,
        startStack: Math.max(200, buyIn - contrib) + contrib,
        initialHand: hands[i].slice(),
        hand: hands[i].slice(),
        discards: [],
        drawn: [],
        drawCount: dc,
        hasDrawn: dc !== null,
        folded: false,
        allIn: false,
        streetBet: sbBet,
        totalContrib: contrib,
        actedRaiseId: (pz.currentBet > 0 && sbBet === pz.currentBet) ? 0 : -1,
        lastAction: pz.lastActions ? (pz.lastActions[i] || '') : (dc === 0 ? 'pat' : dc != null ? 'draw' : ''),
        lastActionAmt: sbBet || (dc != null ? dc : 0),
        revealed: false,
        handsWon: 0,
        handsPlayed: 1,
        vpipCount: 0,
        pfrCount: 0,
        vpipThisHand: false,
        pfrThisHand: false,
        rebuys: 0
      });
    }

    const st = {
      rules,
      handNumber: 1,
      btnSeat: pz.btnSeat || 0,
      sbSeat: rules.gameMode === 'jacks_or_better' ? -1 : (pz.btnSeat + 1) % rules.playerCount,
      bbSeat: rules.gameMode === 'jacks_or_better' ? -1 : (pz.btnSeat + (rules.playerCount === 2 ? 1 : 2)) % rules.playerCount,
      sb: rules.sb,
      bb: rules.bb,
      anteAmt: rules.anteEnabled ? rules.anteAmt : 0,
      carriedPot: 0,
      carriedPotNext: 0,
      openerSeat: pz.openerSeat != null ? pz.openerSeat : -1,
      passedOut: false,
      phase: pz.phase,
      turn: pz.turn,
      currentBet: pz.currentBet || 0,
      lastFullRaiseSize: Math.max(rules.bb, pz.currentBet || 0),
      raiseId: 0,
      raisesThisPhase: pz.currentBet > 0 ? 1 : 0,
      lastAggressor: pz.currentBet > 0 ? 1 : -1,
      reshuffleCount: 0,
      deck,
      discardPile: [],
      players,
      history: players.filter(pl => pl.drawCount !== null).map(pl => ({
        phase: 'draw', seat: pl.seat, action: pl.drawCount === 0 ? 'pat' : 'draw', amount: pl.drawCount
      })),
      pots: buildPots(players, 0),
      winners: null,
      revealedSeats: [],
      ended: false,
      uncalledRefund: null,
      puzzleId: pz.id,
      cryptoProofOk: null,
      rngSeed: 20261225,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };
    if (pz.currentBet > 0) {
      const agg = players.find(pl => pl.streetBet === pz.currentBet);
      if (agg) st.history.push({ phase: pz.phase, seat: agg.seat, action: 'bet', amount: pz.currentBet });
    }
    return st;
  }

  const api = {
    SUIT_CODES,
    SUIT_SYMS,
    FACE_LABELS,
    JOKER_RED,
    PHASES,
    FULL52,
    FULL53,
    HAND_CAT_KEYS,
    RULE_PRESETS,
    PUZZLES,
    cleanZero,
    isJoker,
    suitOf,
    faceOf,
    rankOf,
    rankLabel,
    cardCode,
    cardLabel,
    parseCard,
    deckForRules,
    deckSizeOf,
    isCardInDeck,
    normalizeRules,
    ruleShortTag,
    encodeRulesParam,
    decodeRulesParam,
    unitBetOf,
    makeRng,
    shuffleDeck,
    eval5NoJoker,
    eval5HighWithBug,
    eval5Low27Raw,
    eval5Score,
    evaluateHand,
    formatLowLabel,
    compareEval,
    compareHands,
    hasJacksOrBetter,
    handHasAceOrBug,
    maxDrawAllowed,
    validateDiscardIndices,
    buildPots,
    refundUncalledBet,
    totalPotAmount,
    cloneState,
    createSessionSeats,
    startHand,
    legalActions,
    applyDraw,
    applyAction,
    visibleState,
    exportRecord,
    importRecord,
    loadPuzzleState
  };

  root.DrawCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
