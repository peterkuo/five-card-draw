// Gate 2: Property-Based Invariants, Strict Zero-Peek Isolation & Puzzle Integrity (Five-Card Draw)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../draw-core.js');
const AI = createRequire(import.meta.url)('../draw-ai.js');

const rng = Core.makeRng(98765);

// 1. Validate all 10 classic puzzles: ZERO duplicate cards & exact deck membership!
assert.equal(Core.PUZZLES.length, 10, 'Must have exactly 10 classic puzzles');
for (const pz of Core.PUZZLES) {
  const st = Core.loadPuzzleState(pz.id);
  const seen = new Set();
  for (const pl of st.players) {
    assert.equal(pl.hand.length, 5, `Puzzle ${pz.id} seat ${pl.seat} must have 5 cards`);
    for (const c of pl.hand) {
      assert.ok(Core.isCardInDeck(c, st.rules), `Puzzle ${pz.id} card ${Core.cardCode(c)} invalid`);
      assert.ok(!seen.has(c), `Puzzle ${pz.id} DUPLICATE card ${Core.cardCode(c)}!`);
      seen.add(c);
    }
  }
  assert.ok(!st.ended && st.turn >= 0, `Puzzle ${pz.id} must start active`);
}

// 2. Card conservation, chip sum conservation (incl. carriedPot!), zero-peek visibleState & terminal lock across 120 games
for (let g = 0; g < 120; g++) {
  const gm = ['classic', 'jacks_or_better', 'deuce_to_seven'][g % 3];
  const n = 2 + (g % 5); // 2..6 seats!
  const limitType = ['pot', 'no', 'fixed'][g % 3];
  const jokerBug = g % 4 === 0;
  const maxDrawMode = g % 5 === 0 ? '3ace' : '5';
  const rules = Core.normalizeRules(Object.assign({}, Core.RULE_PRESETS[gm], {
    playerCount: n, limitType, jokerBug, maxDrawMode
  }));
  const carryInit = gm === 'jacks_or_better' && g % 6 === 0 ? 50 : 0;
  let st = Core.startHand({
    rules,
    carriedPot: carryInit,
    deck: Core.shuffleDeck(Core.deckForRules(rules), rng),
    rngSeed: 1000 + g
  });
  const totalMoney = st.players.reduce((a, p) => a + p.startStack, 0) + carryInit;
  const deckSize = Core.deckSizeOf(rules);
  const undoSnaps = [];

  let guard = 0;
  while (!st.ended && guard++ < 120) {
    // Deck + DiscardPile + Hands conservation
    const allCards = [...st.deck, ...st.discardPile, ...st.players.flatMap(p => p.hand)];
    assert.equal(allCards.length, deckSize, `Game ${g}: card count mismatch`);
    assert.equal(new Set(allCards).size, deckSize, `Game ${g}: duplicate card found`);

    // Chip conservation
    const curMoney = st.players.reduce((a, p) => a + p.stack + p.totalContrib, 0) + st.carriedPot;
    assert.equal(curMoney, totalMoney, `Game ${g}: mid-hand chip leak`);

    // Strict zero-peek visibleState check
    const viewer = st.turn;
    const vs = Core.visibleState(st, viewer);
    assert.equal(vs.deck.length, 0, 'Deck MUST be stripped in visibleState');
    assert.equal(vs.discardPile.length, 0, 'discardPile MUST be stripped in visibleState');
    for (let s = 0; s < n; s++) {
      if (s !== viewer) {
        assert.equal(vs.players[s].hand.length, 0, 'Opponent hand MUST be stripped in visibleState');
        assert.equal(vs.players[s].discards.length, 0, 'Opponent discards MUST be stripped');
        assert.equal(vs.players[s].drawn.length, 0, 'Opponent drawn MUST be stripped');
        assert.equal(vs.players[s].handCount, 5);
      } else {
        assert.equal(vs.players[s].hand.length, 5);
      }
    }

    undoSnaps.push(Core.cloneState(st));
    const move = AI.chooseAction(vs, viewer, 1 + (g % 6), { seed: g * 137 + guard });
    if (st.phase === 'draw') {
      st = Core.applyDraw(st, viewer, move.discardIndices || []);
    } else {
      st = Core.applyAction(st, viewer, move.action, move.amount);
    }
  }

  assert.equal(st.ended, true, `Game ${g} did not end`);
  const endMoney = st.players.reduce((a, p) => a + p.stack, 0) + (st.passedOut ? st.carriedPotNext : 0);
  assert.equal(endMoney, totalMoney, `Game ${g}: end-hand chip mismatch`);
  assert.ok(!st.players.some(p => p.stack < 0 || Object.is(p.stack, -0)), 'No negative or -0 stacks');

  // Terminal lock check
  assert.throws(() => Core.applyAction(st, 0, 'fold'), /already ended/);
  assert.ok(undoSnaps.length > 0);
}

console.log('PASS test-properties: 10 puzzles unique/valid, 120 games (2-6p/Bug/3ace/JoB/2-7) card/chip conservation, zero-peek & terminal lock OK');
