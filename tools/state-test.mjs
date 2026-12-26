// 1,000-game headless state-machine stress test for Five-Card Draw Poker
// Uses shared webapp-kit invariants (KNOWN_BUGS #1-#31).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../draw-core.js');
const AI = require('../draw-ai.js');
const P2P = require('../p2p-net.js');

const SECRET_KEYS = ['hand', 'initialHand', 'discards', 'drawn', 'deck', 'discardPile', 'rngSeed', 'seed'];
const ALLOWED_STATES = ['predraw', 'draw', 'postdraw', 'showdown'];

function getTotalChips(state) {
  let sum = state.carriedPot || 0;
  for (const p of state.players) {
    sum += p.stack + (state.ended ? 0 : p.totalContrib);
  }
  return sum;
}

function getExpectedTotal(state) {
  // runStressTest snapshots expectedTotal immediately after createGame(seed)
  return getTotalChips(state);
}

function assertSpectatorClean(rawState) {
  const safe = P2P.filterSpectatorMessage({ type: 'fcd_state', state: rawState });
  assert.ok(safe && safe.state, '[#8] filterSpectatorMessage returned null');
  assert.equal(safe.state.deck, undefined, '[#8] spectator deck leaked');
  assert.equal(safe.state.discardPile, undefined, '[#8] spectator discardPile leaked');
  assert.equal(safe.state.rngSeed, undefined, '[#8] spectator rngSeed leaked');
  assert.equal(safe.state.seed, undefined, '[#8] spectator seed leaked');
  assert.equal(safe.state.processedReqIds, undefined, '[#8] spectator processedReqIds leaked');
  const rev = new Set(Array.isArray(safe.state.revealedSeats) ? safe.state.revealedSeats : []);
  for (const p of safe.state.players) {
    if (!rev.has(p.seat) && !p.revealed) {
      assert.deepEqual(p.hand, [], `[#8] spectator hand leaked for seat ${p.seat}`);
    }
    assert.deepEqual(p.initialHand, [], `[#8] spectator initialHand leaked for seat ${p.seat}`);
    assert.deepEqual(p.discards, [], `[#8] spectator discards leaked for seat ${p.seat}`);
    assert.deepEqual(p.drawn, [], `[#8] spectator drawn leaked for seat ${p.seat}`);
  }
  if (Array.isArray(safe.state.history)) {
    for (const h of safe.state.history) {
      assert.equal(h.discards, undefined, '[#8] spectator history.discards leaked');
      assert.equal(h.drawn, undefined, '[#8] spectator history.drawn leaked');
    }
  }
}

const adapter = {
  createGame(seed) {
    const gm = ['classic', 'jacks_or_better', 'deuce_to_seven'][seed % 3];
    const limitType = ['pot', 'no', 'fixed'][Math.floor(seed / 3) % 3];
    const playerCount = 2 + (seed % 5); // 2..6 seats incl. Heads-Up
    const jokerBug = seed % 4 === 0;
    const maxDrawMode = seed % 5 === 0 ? '3ace' : '5';
    const anteEnabled = gm === 'jacks_or_better' || seed % 7 === 0;
    const rules = Core.normalizeRules({
      preset: gm === 'classic' && limitType === 'no' ? 'classic_nl' : gm,
      gameMode: gm,
      limitType,
      playerCount,
      jokerBug,
      maxDrawMode,
      anteEnabled,
      anteAmt: 10,
      sb: 10,
      bb: 20,
      buyInBB: [50, 100, 200][seed % 3]
    });
    const carriedPot = gm === 'jacks_or_better' && seed % 6 === 0 ? 50 : 0;
    const rng = Core.makeRng(seed * 2654435761);
    return Core.startHand({
      rules,
      handNumber: 1 + (seed % 50),
      btnSeat: seed % playerCount,
      carriedPot,
      deck: Core.shuffleDeck(Core.deckForRules(rules), rng),
      rngSeed: seed
    });
  },

  getTotalResources(state) {
    // Passed-out Jacks or Better hand carries total pot forward in carriedPotNext
    if (state.ended && state.passedOut) {
      return state.players.reduce((s, p) => s + p.stack, 0) + (state.carriedPotNext || 0);
    }
    return getExpectedTotal(state);
  },

  isGameOver(state) {
    return Boolean(state.ended);
  },

  getCurrentActor(state) {
    return state.turn;
  },

  generateRandomAction(state, actorId, actionSeed) {
    const rng = Core.makeRng(actionSeed);
    const p = state.players[actorId];
    if (state.phase === 'draw') {
      const maxD = Core.maxDrawAllowed(p.hand, state.rules);
      const idxs = [0, 1, 2, 3, 4];
      for (let i = idxs.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = idxs[i]; idxs[i] = idxs[j]; idxs[j] = tmp;
      }
      const k = Math.floor(rng() * (maxD + 1));
      let chosen = idxs.slice(0, k);
      if (state.rules.maxDrawMode === '3ace' && chosen.length === 4) {
        const aceIdx = p.hand.findIndex(c => Core.isJoker(c) || (c % 13) === 0);
        if (aceIdx >= 0) {
          chosen = [0, 1, 2, 3, 4].filter(i => i !== aceIdx);
        } else {
          chosen = chosen.slice(0, 3);
        }
      }
      return { seat: actorId, action: chosen.length === 0 ? 'pat' : 'draw', amount: chosen };
    }

    const leg = Core.legalActions(state, actorId);
    const choices = [];
    if (leg.canCheck) choices.push({ seat: actorId, action: 'check', amount: 0 });
    if (leg.canCall) choices.push({ seat: actorId, action: 'call', amount: leg.callAmt });
    if (leg.canFold && rng() < 0.35) choices.push({ seat: actorId, action: 'fold', amount: 0 });
    if (leg.canBet) {
      const targets = [leg.minTo, leg.halfPotTo, leg.potRaiseTo, leg.maxTo];
      const tgt = targets[Math.floor(rng() * targets.length)];
      choices.push({ seat: actorId, action: 'bet', amount: tgt });
    }
    if (leg.canRaise) {
      const targets = [leg.minTo, leg.potRaiseTo, leg.maxTo];
      const tgt = targets[Math.floor(rng() * targets.length)];
      choices.push({ seat: actorId, action: 'raise', amount: tgt });
    }
    if (leg.canAllIn && rng() < 0.15) {
      choices.push({ seat: actorId, action: 'allin', amount: leg.allInTo });
    }
    if (!choices.length) {
      return { seat: actorId, action: leg.canCheck ? 'check' : 'fold', amount: 0 };
    }
    return choices[Math.floor(rng() * choices.length)];
  },

  applyAction(state, envelope) {
    const meta = {
      reqId: envelope.reqId,
      seq: envelope.seq,
      controllerEpoch: envelope.controllerEpoch
    };
    const seat = envelope.seat != null ? envelope.seat : state.turn;
    if (state.phase === 'draw' && (envelope.action === 'draw' || envelope.action === 'pat')) {
      return Core.applyDraw(state, seat, envelope.amount || [], meta);
    }
    return Core.applyAction(state, seat, envelope.action, envelope.amount, meta);
  },

  simulateReconnectTakeover(state, actorId) {
    const next = Core.cloneState(state);
    const oldEpoch = next.controllerEpoch || 0;
    next.controllerEpoch = oldEpoch + 1;
    if (next.players[actorId]) {
      next.players[actorId].isAI = !next.players[actorId].isAI;
    }
    // Verify stale controllerEpoch action is discarded silently!
    if (!next.ended && next.turn >= 0) {
      const stale = Core.applyAction(next, next.turn, next.phase === 'draw' ? 'pat' : 'check', 0, {
        controllerEpoch: oldEpoch
      });
      assert.equal(stale, next, '[#3] Stale controllerEpoch command must be ignored');
    }
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    assertSpectatorClean(state);
    const vs = Core.visibleState(state, playerId);
    assert.equal(vs.deck.length, 0, '[#8] visibleState deck leaked');
    assert.equal(vs.discardPile.length, 0, '[#8] visibleState discardPile leaked');
    assert.equal(vs.rngSeed, undefined, '[#8] visibleState rngSeed leaked');
    for (const h of vs.history) {
      if (h.seat !== playerId) {
        assert.equal(h.discards, undefined, '[#8] visibleState history.discards leaked');
        assert.equal(h.drawn, undefined, '[#8] visibleState history.drawn leaked');
      }
    }
    if (!state.ended) {
      return vs;
    }
    // At showdown, only legitimately revealedSeats hands may be visible (still verify all other secret fields).
    const revSet = new Set(Array.isArray(vs.revealedSeats) ? vs.revealedSeats : []);
    for (const p of vs.players) {
      if (p.seat !== playerId && !revSet.has(p.seat) && !p.revealed) {
        assert.deepEqual(p.hand, [], `[#8] unrevealed showdown hand leaked for seat ${p.seat}`);
      }
    }
    return Object.assign({}, vs, {
      players: vs.players.map(p => (p.seat !== playerId && revSet.has(p.seat) ? Object.assign({}, p, { hand: [] }) : p))
    });
  },

  deriveUIState(state, actorId) {
    const vs = Core.visibleState(state, actorId);
    const me = vs.players[actorId];
    const handEval = me && me.hand.length === 5 ? Core.evaluateHand(me.hand, vs.rules) : null;
    const rangeTags = vs.players.map(p => AI.interpretDrawRange(p.drawCount, vs.rules.gameMode));
    return { phase: vs.phase, pot: vs.pot, legal: vs.legal, handEval, rangeTags };
  },

  checkCustomInvariants(state) {
    const deckSize = Core.deckSizeOf(state.rules);
    const allCards = [...state.deck, ...state.discardPile, ...state.players.flatMap(p => p.hand)];
    assert.equal(allCards.length, deckSize, `[#4] card count ${allCards.length} !== ${deckSize}`);
    assert.equal(new Set(allCards).size, deckSize, '[#4] duplicate card detected');
    assert.equal(Number.isInteger(state.seq) && state.seq >= 0, true, '[#9] invalid seq');
    assert.equal(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, true, '[#3] invalid controllerEpoch');
    for (const p of state.players) {
      assert.equal(p.hand.length, 5, `[#4] seat ${p.seat} hand size ${p.hand.length} !== 5`);
      assert.equal(Object.is(p.stack, -0), false, '[#4] -0 stack detected');
      assert.equal(Number.isInteger(p.stack) && p.stack >= 0, true, `[#4] bad stack ${p.stack}`);
    }
  },

  cleanup() {
    if (typeof global.gc === 'function') global.gc();
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 150,
  baseSeed: 2026,
  allowedStates: ALLOWED_STATES,
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'five-card-draw'
});

// ---- Targeted extra regression assertions (KNOWN_BUGS #15, #17, #20, #28) ----
{
  // #15: Terminal reqId idempotency MUST run BEFORE ended check
  let s = adapter.createGame(101);
  let lastReq = '';
  let stepN = 0;
  while (!s.ended) {
    const leg = Core.legalActions(s, s.turn);
    const act = s.phase === 'draw' ? 'pat' : (leg.canFold ? 'fold' : 'check');
    const amt = s.phase === 'draw' ? [] : 0;
    lastReq = `end-req-${++stepN}`;
    s = Core.applyAction(s, s.turn, act, amt, { reqId: lastReq });
  }
  assert.equal(Core.applyAction(s, 0, 'fold', 0, { reqId: lastReq }), s, '[#15] terminal reqId must return idempotently');
  assert.throws(() => Core.applyAction(s, 0, 'fold', 0, { reqId: 'brand-new-req' }), /already ended/);

  // #17/#20: NaN / Infinity / null / '' / boolean bet amounts rejected
  const bs = adapter.createGame(202);
  assert.equal(bs.phase, 'predraw');
  const seat = bs.turn;
  for (const bad of [NaN, Infinity, -Infinity, null, '', false, true]) {
    assert.throws(() => Core.applyAction(bs, seat, 'raise', bad), /Invalid bet\/raise/);
  }
  // #20: Legal seat 0 must not be rejected as falsy; non-integer seat rejected
  assert.throws(() => Core.applyAction(bs, undefined, 'check'), /Not seat/);
  assert.throws(() => Core.applyAction(bs, '0', 'check'), /Not seat/);

  // All 10 classic puzzles: DRAW5-RECORD v1 lossless round-trip
  for (const pz of Core.PUZZLES) {
    const ps = Core.loadPuzzleState(pz.id);
    const rec = Core.exportRecord(ps);
    const back = Core.importRecord(rec);
    assert.equal(back.puzzleId, pz.id);
    assert.equal(back.phase, ps.phase);
    assert.equal(back.turn, ps.turn);
  }
}
