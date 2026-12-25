// Gate 5: Mental Poker 257-bit SRA (deckSize: 52 & 53 Bug) + Private Draw Replacement + P2P Adversarial Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');

// 1. Test BOTH deckSize=52 (Classic / 2-7 / Jacks+) and deckSize=53 (with JR Bug)
for (const deckSize of [52, 53]) {
  const playerIds = ['seat0', 'seat1', 'seat2', 'seat3', 'seat4'];
  const proto = MP.runFullProtocol(playerIds, { deckSize, handSize: 5 });
  const hands = proto.dealHands();
  const seen = new Set();

  // Mode A: 5 private hole cards per seat
  for (const pid of playerIds) {
    assert.equal(hands[pid].length, 5);
    for (const id of hands[pid]) {
      assert.ok(id >= 0 && id < deckSize);
      assert.ok(!seen.has(id));
      seen.add(id);
    }
  }

  // Draw Phase: drawNextPrivateCard(ownerId) exclusively delivers replacements to ownerId!
  let draws = 0;
  while (true) {
    const ownerId = playerIds[draws % playerIds.length];
    const next = proto.drawNextPrivateCard(ownerId);
    if (!next) break;
    draws++;
    assert.equal(next.ownerId, ownerId);
    assert.equal(next.tokensFromOthers.length, playerIds.length - 1, 'Every non-owner releases 1 key exclusively to owner');
    assert.ok(!seen.has(next.card), 'Duplicate drawn replacement card');
    seen.add(next.card);
  }
  assert.equal(draws, deckSize - playerIds.length * 5);
  assert.equal(seen.size, deckSize);

  const proof = proto.buildProofBundle();
  const ver = MP.verifyProofBundle(proof);
  assert.equal(ver.ok, true, `Valid proof must verify for deckSize=${deckSize}`);
  assert.equal(ver.deckOrder.length, deckSize);

  // Adversarial Attack 1: Wrong prime modulus
  assert.equal(MP.verifyProofBundle(Object.assign({}, proof, { primeHex: 'deadbeef' })).ok, false);
  // Adversarial Attack 2: Shuffle tamper
  const badShuffle = JSON.parse(JSON.stringify(proof));
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false);
  // Adversarial Attack 3: Forged decryption key
  const badKey = JSON.parse(JSON.stringify(proof));
  badKey.participants[0].cardKeys[0].d = '12345';
  assert.equal(MP.verifyProofBundle(badKey).ok, false);
  // Adversarial Attack 4: Relock tamper
  const badRelock = JSON.parse(JSON.stringify(proof));
  const tmp = badRelock.relockTranscript[1][0];
  badRelock.relockTranscript[1][0] = badRelock.relockTranscript[1][1];
  badRelock.relockTranscript[1][1] = tmp;
  assert.equal(MP.verifyProofBundle(badRelock).ok, false);

  // Voluntary leave key handover
  const unrev = [proto.plan.publicStock[0], proto.plan.publicStock[1]];
  assert.equal(Object.keys(MP.exportRemainingKeys(proto.participants[1], unrev).keys).length, 2);
}

// 2. Spectator redaction & Array.isArray safety checks (drawCount stays public!)
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_draw_private', card: 1 }), null);
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', d: 'abc' }));
assert.equal(P2P.filterSpectatorMessage({ type: 'fcd_private_hand', hand: [1, 2, 3, 4, 5] }), null);

const leaked = {
  type: 'state_sync',
  state: {
    deck: [1, 2],
    discardPile: [3, 4],
    revealedSeats: [1],
    players: [
      { seat: 0, hand: [0, 1, 2, 3, 4], discards: [5], drawn: [6], drawCount: 1, revealed: false },
      { seat: 1, hand: [10, 11, 12, 13, 14], discards: [], drawn: [], drawCount: 0, revealed: true }
    ]
  }
};
const clean = P2P.filterSpectatorMessage(leaked);
assert.equal(clean.state.deck, undefined);
assert.equal(clean.state.discardPile, undefined);
assert.deepEqual(clean.state.players[0].hand, []);
assert.deepEqual(clean.state.players[0].discards, []);
assert.deepEqual(clean.state.players[0].drawn, []);
assert.equal(clean.state.players[0].handCount, 5);
assert.equal(clean.state.players[0].drawCount, 1, 'drawCount remains public for spectators');
assert.deepEqual(clean.state.players[1].hand, [10, 11, 12, 13, 14]);
assert.equal(clean.state.players[1].drawCount, 0);

// Malformed non-array resilience
const malformed = P2P.filterSpectatorMessage({
  type: 'fcd_state',
  state: { revealedSeats: null, players: [{ seat: 0, hand: null, discards: 'bad', drawn: 123, drawCount: 2, revealed: false }] }
});
assert.deepEqual(malformed.state.players[0].hand, []);
assert.deepEqual(malformed.state.players[0].discards, []);
assert.deepEqual(malformed.state.players[0].drawn, []);

assert.equal(P2P.PEER_PREFIX, 'taione-fcd-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);

console.log('PASS test-crypto-p2p: SRA 52/53 Mode A + drawNextPrivateCard, 4 attacks rejected, handover, spectator redaction & Array.isArray guards OK');
