// Gate 1: Independent Reference Model Differential Testing (Five-Card Draw)
// Cross-checks High 5-card, 2-7 Lowball (A high, no wheel, straights/flushes hurt), Strict Bug Joker,
// Jacks-or-Better opener + carry-over pot, 3-or-4-with-Ace rule, Pot-Limit math, HU BTN=SB,
// uncalled bet refund, mid-draw discardPile reshuffle (excl. self), and 50 DRAW5-RECORD v1 round-trips.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../draw-core.js');

function refRank(id) { const f = id % 13; return f === 0 ? 14 : f + 1; }
function refSuit(id) { return (id / 13) | 0; }

function refEval5(cards, allowWheel) {
  const ranks = cards.map(refRank).sort((a, b) => b - a);
  const suits = cards.map(refSuit);
  const isFlush = suits.every(s => s === suits[0]);
  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  const uniq = [...new Set(ranks)].sort((a, b) => b - a);
  let strHigh = 0;
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) strHigh = uniq[0];
    else if (allowWheel && uniq.join(',') === '14,5,4,3,2') strHigh = 5;
  }
  let cat = 0, tie = ranks.slice();
  if (isFlush && strHigh) { cat = 8; tie = [strHigh]; }
  else if (groups[0][1] === 4) { cat = 7; tie = [groups[0][0], groups[1][0]]; }
  else if (groups[0][1] === 3 && groups[1][1] === 2) { cat = 6; tie = [groups[0][0], groups[1][0]]; }
  else if (isFlush) { cat = 5; tie = ranks.slice(); }
  else if (strHigh) { cat = 4; tie = [strHigh]; }
  else if (groups[0][1] === 3) { cat = 3; tie = groups.map(g => g[0]); }
  else if (groups[0][1] === 2 && groups[1][1] === 2) { cat = 2; tie = groups.map(g => g[0]); }
  else if (groups[0][1] === 2) { cat = 1; tie = groups.map(g => g[0]); }
  while (tie.length < 5) tie.push(0);
  return [cat, ...tie];
}

function refCmpArr(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

const rng = Core.makeRng(20261229);
let pairsChecked = 0;

// 1. Differential comparisons: 800 Classic High pairs + 800 2-7 Lowball pairs
for (let i = 0; i < 800; i++) {
  const sh = Core.shuffleDeck(Core.FULL52, rng);
  const a = sh.slice(0, 5), b = sh.slice(5, 10);
  assert.equal(Core.compareHands(a, b, Core.RULE_PRESETS.classic), refCmpArr(refEval5(a, true), refEval5(b, true)), `High pair #${i}`);
  // 2-7 Lowball: exact inverse of High with allowWheel = false
  assert.equal(Core.compareHands(a, b, Core.RULE_PRESETS.deuce_to_seven), -refCmpArr(refEval5(a, false), refEval5(b, false)), `2-7 pair #${i}`);
  pairsChecked += 2;
}

const p = s => s.split(' ').map(Core.parseCard);

// 2. Targeted 2-7 Lowball & Bug Joker & Jacks+ rules checks
assert.equal(Core.compareHands(p('S7 H5 D4 C3 H2'), p('S8 H6 D4 C3 H2'), Core.RULE_PRESETS.deuce_to_seven), 1); // 7-5 beats 8-6
assert.equal(Core.compareHands(p('S8 H6 D4 C3 H2'), p('SA H5 D4 C3 H2'), Core.RULE_PRESETS.deuce_to_seven), 1); // 8-low beats A-5 (A high!)
assert.equal(Core.compareHands(p('SA H5 D4 C3 H2'), p('S2 H2 D3 C4 H6'), Core.RULE_PRESETS.deuce_to_seven), 1); // A-5 is Ace-high (NOT a straight!), so it beats Pair of 2s!
assert.equal(Core.compareHands(p('SK HQ DJ C9 S8'), p('S6 H5 D4 C3 H2'), Core.RULE_PRESETS.deuce_to_seven), 1); // K-high beats straight 6-5-4-3-2!
assert.equal(Core.compareHands(p('S2 H2 D3 C4 H5'), p('S7 S5 S4 S3 S2'), Core.RULE_PRESETS.deuce_to_seven), 1); // Pair of 2s beats flush!
// Bug Joker High: Five Aces > Royal Flush; Bug completes Straight/Flush/Ace
const bugRules = Object.assign({}, Core.RULE_PRESETS.classic, { jokerBug: true });
assert.equal(Core.compareHands(p('SA DA HA CA JR'), p('SK SQ SJ S10 S9'), bugRules), 1); // 5 Aces > K-high St-Flush
assert.equal(Core.compareHands(p('SA DA HA CA JR'), p('SA SK SQ SJ S10'), bugRules), 1); // 5 Aces > Royal Flush
assert.equal(Core.evaluateHand(p('SA SK SQ SJ JR'), bugRules).isRoyal, true);
assert.equal(Core.evaluateHand(p('H9 H7 H5 H3 JR'), bugRules).catKey, 'handFlush');
assert.equal(Core.evaluateHand(p('S8 H7 D6 C5 JR'), bugRules).catKey, 'handStraight');
// Bug in 2-7 Lowball: JR + 7-5-4-2 = 7-5-4-3-2 (#1 nuts!)
const bug27 = Object.assign({}, Core.RULE_PRESETS.deuce_to_seven, { jokerBug: true });
assert.equal(Core.evaluateHand(p('S7 H5 D4 C2 JR'), bug27).isLowNuts, true);

// 3. Jacks or Better opener gate + All-check carry-over pot!
{
  const job = Core.normalizeRules(Object.assign({}, Core.RULE_PRESETS.jacks_or_better, { playerCount: 3 }));
  const st = Core.startHand({
    rules: job,
    btnSeat: 2,
    presetHands: [p('H10 C10 D5 S4 C2'), p('H9 C9 D6 S3 C2'), p('HK D8 S7 C4 H2')]
  });
  assert.equal(Core.hasJacksOrBetter(p('H10 C10 D5 S4 C2'), job), false);
  assert.equal(Core.hasJacksOrBetter(p('HJ CJ D5 S4 C2'), job), true);
  assert.equal(Core.hasJacksOrBetter(p('HJ JR D5 S4 C2'), bugRules), false); // Strict Bug = Ace, so A-J high does NOT qualify
  assert.equal(Core.hasJacksOrBetter(p('HA JR D5 S4 C2'), bugRules), true);  // Strict Bug pairs Ace -> AA qualifies!
  let cur = st;
  assert.equal(Core.legalActions(cur, 0).canBet, false, 'TT cannot open in Jacks or Better');
  cur = Core.applyAction(cur, 0, 'check');
  cur = Core.applyAction(cur, 1, 'check');
  cur = Core.applyAction(cur, 2, 'check');
  assert.equal(cur.ended, true);
  assert.equal(cur.passedOut, true);
  assert.equal(cur.carriedPotNext, 30, 'All-check pot of 30 carries over');
  const nextH = Core.startHand({ rules: job, carriedPot: cur.carriedPotNext, seats: cur.players });
  assert.equal(Core.totalPotAmount(nextH.players, nextH.carriedPot), 60, 'Carried 30 + new 30 antes = 60');
}

// 4. Max 3 (or 4 keeping an Ace) house rule enforcement
{
  const r3a = Object.assign({}, Core.RULE_PRESETS.classic, { maxDrawMode: '3ace' });
  assert.equal(Core.validateDiscardIndices(p('SK HQ D9 C5 H2'), [0, 1, 2, 3], r3a).ok, false);
  assert.equal(Core.validateDiscardIndices(p('SK HQ D9 C5 H2'), [0, 1, 2], r3a).ok, true);
  assert.equal(Core.validateDiscardIndices(p('SA HQ D9 C5 H2'), [1, 2, 3, 4], r3a).ok, true);
  assert.equal(Core.validateDiscardIndices(p('SA HQ D9 C5 H2'), [0, 1, 2, 3], r3a).ok, false); // must keep the Ace!
}

// 5. Heads-Up BTN=SB acts FIRST predraw, BB acts FIRST postdraw + Exact Pot-Limit math
{
  const hu = Core.normalizeRules({ preset: 'classic', limitType: 'pot', playerCount: 2, sb: 10, bb: 20 });
  let st = Core.startHand({ rules: hu, btnSeat: 0, deck: Core.shuffleDeck(Core.FULL52, Core.makeRng(12)) });
  assert.equal(st.sbSeat, 0);
  assert.equal(st.bbSeat, 1);
  assert.equal(st.turn, 0, 'HU BTN/SB acts first pre-draw');
  // pot = 30, callAmt = 10, currentBet = 20 -> maxRaiseTo = 20 + (30 + 10) = 60
  assert.equal(Core.legalActions(st, 0).maxTo, 60);
  st = Core.applyAction(st, 0, 'call');
  st = Core.applyAction(st, 1, 'check');
  assert.equal(st.phase, 'draw');
  assert.equal(st.turn, 1, 'Draw phase starts clockwise after BTN (=BB in HU)');
  st = Core.applyDraw(st, 1, [0]);
  st = Core.applyDraw(st, 0, []);
  assert.equal(st.phase, 'postdraw');
  assert.equal(st.turn, 1, 'HU BB acts first post-draw');
}

// 6. Mid-draw Discard-Pile Reshuffle (6 players ALL discarding 5 = 30 drawn > 22 left in deck!)
// Guarantees NO player receives back any of their OWN just-discarded cards!
{
  const six = Core.normalizeRules({ preset: 'classic', playerCount: 6, limitType: 'pot', maxDrawMode: '5' });
  let st = Core.startHand({ rules: six, deck: Core.shuffleDeck(Core.FULL52, Core.makeRng(99)) });
  while (st.phase === 'predraw') {
    const leg = Core.legalActions(st, st.turn);
    st = Core.applyAction(st, st.turn, leg.canCheck ? 'check' : 'call');
  }
  assert.equal(st.phase, 'draw');
  assert.equal(st.deck.length, 22);
  while (st.phase === 'draw') {
    const s = st.turn;
    const beforeDrop = st.players[s].hand.slice();
    st = Core.applyDraw(st, s, [0, 1, 2, 3, 4]);
    const overlap = st.players[s].hand.filter(c => beforeDrop.includes(c));
    assert.equal(overlap.length, 0, `Seat ${s} received own discarded card!`);
  }
  assert.ok(st.reshuffleCount >= 1, 'Discard pile must have been reshuffled');
  // Conservation check: 6 hands (30) + deck + discardPile == 52 unique cards!
  const all = [...st.deck, ...st.discardPile, ...st.players.flatMap(pl => pl.hand)];
  assert.equal(all.length, 52);
  assert.equal(new Set(all).size, 52);
}

// 7. Uncalled Bet Refund check
{
  const nl = Core.normalizeRules(Object.assign({}, Core.RULE_PRESETS.classic_nl, { playerCount: 2 }));
  const seats = [
    { seat: 0, name: 'Big', isAI: false, stack: 1000, buyIn: 1000 },
    { seat: 1, name: 'Short', isAI: true, stack: 100, buyIn: 100 }
  ];
  let st = Core.startHand({ rules: nl, seats, btnSeat: 0 });
  st = Core.applyAction(st, 0, 'allin');
  st = Core.applyAction(st, 1, 'call');
  st = Core.applyDraw(st, 1, []);
  st = Core.applyDraw(st, 0, []);
  assert.equal(st.ended, true);
  assert.ok(st.uncalledRefund && st.uncalledRefund.seat === 0 && st.uncalledRefund.amount === 900);
}

// 8. DRAW5-RECORD v1 lossless round-trip across 50 random hands (all 3 game modes + Bug!)
for (let i = 0; i < 50; i++) {
  const gm = ['classic', 'jacks_or_better', 'deuce_to_seven'][i % 3];
  const r = Core.normalizeRules(Object.assign({}, Core.RULE_PRESETS[gm], {
    playerCount: 2 + (i % 4),
    jokerBug: i % 5 === 0
  }));
  let st = Core.startHand({ rules: r, deck: Core.shuffleDeck(Core.deckForRules(r), Core.makeRng(7000 + i)), rngSeed: 7000 + i });
  let guard = 0;
  while (!st.ended && guard++ < 60) {
    if (st.phase === 'draw') {
      const k = i % 3;
      st = Core.applyDraw(st, st.turn, k === 0 ? [] : k === 1 ? [0] : [0, 1]);
    } else {
      const leg = Core.legalActions(st, st.turn);
      if (leg.canCheck) st = Core.applyAction(st, st.turn, 'check');
      else if (leg.canRaise && guard === 2) st = Core.applyAction(st, st.turn, 'raise', leg.minTo);
      else st = Core.applyAction(st, st.turn, 'call');
    }
  }
  const exp = Core.exportRecord(st);
  const rest = Core.importRecord(exp);
  assert.equal(rest.ended, st.ended, `Record #${i} ended mismatch`);
  assert.equal(rest.passedOut, st.passedOut, `Record #${i} passedOut mismatch`);
  assert.deepEqual(rest.players.map(pl => pl.stack), st.players.map(pl => pl.stack), `Record #${i} stacks mismatch`);
}

console.log(`PASS test-differential: ${pairsChecked} High/2-7 pairs + Bug/5A + Jacks+ carry + 3ace + HU + 6p-reshuffle + refund + 50 DRAW5-RECORD OK`);
