// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants -> Require 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const mutants = [
  { id: 'M01', file: 'draw-core.js', find: 'if (!strHigh && allowWheel && (mask & 0x403c) === 0x403c) strHigh = 5;', replace: 'if (!strHigh && (mask & 0x403c) === 0x403c) strHigh = 5;' },
  { id: 'M02', file: 'draw-core.js', find: 'const rankScore = isLow27 ? (LOWBALL_CEIL - rawHigh) : rawHigh;', replace: 'const rankScore = rawHigh;' },
  { id: 'M03', file: 'draw-core.js', find: 'return (9 << 20) | (14 << 16);', replace: 'return (7 << 20) | (14 << 16);' },
  { id: 'M04', file: 'draw-core.js', find: 'return ev.rawCat >= 2 || (ev.rawCat === 1 && ev.ranks[0] >= 11);', replace: 'return ev.rawCat >= 1;' },
  { id: 'M05', file: 'draw-core.js', find: 'if (next.deck.length < need && next.discardPile.length > 0) {', replace: 'if (false) {' },
  { id: 'M06', file: 'draw-core.js', find: 'const potLimitMax = state.currentBet + (pot + callAmt);', replace: 'const potLimitMax = state.currentBet + pot * 2;' },
  { id: 'M07', file: 'draw-core.js', find: "deck: [],        // Strictly hidden!", replace: 'deck: state.deck.slice(), // MUTANT LEAK' },
  { id: 'M08', file: 'draw-core.js', find: 'hand: showHand && Array.isArray(p.hand) ? p.hand.slice() : [],', replace: 'hand: p.hand.slice(),' },
  { id: 'M09', file: 'draw-core.js', find: 'const refund = top.p.totalContrib - secondContrib;', replace: 'const refund = 0;' },
  { id: 'M10', file: 'draw-core.js', find: 'if (!isJoker(keptCard) && (keptCard % 13) !== 0) {', replace: 'if (false) {' },
  { id: 'M11', file: 'mental-poker.js', find: "if (msg.type === 'mp_card_key' && msg.scope !== 'public') return null;", replace: 'if (false) return null;' },
  { id: 'M12', file: 'p2p-net.js', find: "clone.hand = [];", replace: 'clone.hand = handArr.slice();' }
];

let killed = 0;
const work = mkdtempSync(join(tmpdir(), 'fcd-mut-'));
try {
  cpSync(root, work, { recursive: true, filter: p => !p.includes('.git') });
  for (const m of mutants) {
    const fp = join(work, m.file);
    const orig = readFileSync(fp, 'utf8');
    assert.ok(orig.includes(m.find), `Mutant ${m.id} pattern not found in ${m.file}`);
    writeFileSync(fp, orig.replace(m.find, m.replace), 'utf8');
    let survived = true;
    for (const suite of ['tools/test-differential.mjs', 'tools/test-properties.mjs', 'tools/test-crypto-p2p.mjs']) {
      try {
        execFileSync(process.execPath, [suite], { cwd: work, stdio: 'pipe' });
      } catch {
        survived = false;
        break;
      }
    }
    writeFileSync(fp, orig, 'utf8');
    if (!survived) killed++;
    else throw new Error(`Mutant ${m.id} SURVIVED!`);
  }
  console.log(`PASS test-mutation: ${killed}/${mutants.length} KILLED (100%)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
