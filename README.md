# Five-Card Draw Poker

Play free, casual virtual-chip Five-Card Draw Poker directly in your browser (2–6 seats, default 5, including 2-player Heads-Up): **Classic Five-Card Draw (default)**, **Jacks or Better Open**, and **2-7 Single Draw Lowball** with zero external dependencies, instant offline HTML, draw-count range AI (Lv.1–6), exact draw EV evaluation, card & draw-count tracker, 10 classic puzzles, and zero-trust Mental Poker P2P.

- Live site (after publish): https://peterkuo.github.io/five-card-draw/
- Public app directory: https://peterkuo.github.io/webApps/
- Source code: https://github.com/peterkuo/five-card-draw
- License: [MIT License](./LICENSE)

> **Purely casual entertainment.** All chips are virtual with free rebuy at zero. No real money, no deposits, no cash-out, and no gambling links.

## Features

- **Three Classic Modes (1-click switch)**
  - **Classic Five-Card Draw (`classic`, default):** Blinds (Heads-Up BTN posts SB and acts first pre-draw, BB first post-draw) → Pre-Draw Betting → Draw Phase (0–5 replacements, automatic reshuffle of earlier players' discards excluding current player's own discards!) → Post-Draw Betting → Showdown.
  - **Jacks or Better (`jacks_or_better`):** Ante only; first pre-draw opener must hold **JJ+**. If everyone checks, the pot carries over and a new hand is dealt!
  - **2-7 Single Draw Lowball (`deuce_to_seven`):** Aces are high and straights/flushes hurt; **7-5-4-3-2** offsuit is the #1 nuts.
- **Configurable Variants:** Pot-Limit (exact WSOP `currentBet + pot + callAmt`), No-Limit, and Fixed-Limit; Draw limit (`0–5` or `0–3 / 4 keeping an Ace`); optional **53-card Big Joker Bug (`★JR`)** (plays as Ace or completes Straight/Flush/Five-of-a-Kind in High games, best low card in 2-7).
- **Exact Draw EV & Draw-Count Range AI (Lv.1–Lv.6):** Strictly zero-peek (`visibleState` only). Exact 1-card and 2-card draw enumeration (plus CRN sampling for 3–5 card draws), Bayesian opponent range weighting driven by public `drawCount` (Pat / 1 / 2 / 3 / 4–5) × betting aggression from Lv.4+, and calibrated skill ladder.
- **Cards & Draw Counts Tab:** 4×13 (+`★JR`) personal matrix showing cards in hand, newly drawn cards, your discarded dead cards, and showdown reveals, paired with a live public Draw-Count Range table.
- **Zero-Trust Online P2P (Mental Poker SRA):** 257-bit commutative encryption (`deckSize` 52 or 53), Mode A 5-card private deal + `drawNextPrivateCard(ownerId)` private replacement draws, showdown proof verification, 4-char room codes + QR `<svg>`, up to 8 spectators with strict private-hand redaction, 90s reconnect window, and host-delegated AI transparency badge.
- **Undo / Forward Rule:** Against AI, `↶ Undo` is always accepted immediately. Between humans (Pass & Play or P2P), undo sends a consent request.
- **Records & 10 Classic Puzzles:** Save/download/paste-restore `DRAW5-RECORD v1` hands and practice 10 curated scenarios covering keeping pairs, breaking a pair for a 4-card straight flush/royal draw, Trips draw-2 disguise, Stand Pat threats, Snow bluffs, Jacks+ opener, 2-7 Lowball, and Five Aces with the Bug Joker.
- **18 Languages & Responsive Layout:** Desktop dual-pane (`1280×800`) and mobile full-viewport with 4 lightweight bottom tabs (`Table / Cards / Record / Eval`) and `0px` horizontal overflow (`390×844`). Four felt themes and 4-color suits.

## Add to Home Screen & Offline Use

- **iPhone / iPad (Safari):** Tap **Share → Add to Home Screen**, keep **Open as Web App** enabled, and tap **Add**. Installed mode checks updates manually from **Help (`?`) → Check for updates and install**.
- **Android (Chrome):** Open menu **→ Install / Add to Home Screen** and launch from the new icon.
- **Portable Offline HTML:** Open **Help (`?`) → Download offline HTML** (or press `Ctrl+S` / `⌘S`) to save a single self-contained `five-card-draw.html` (excludes online-only scripts and `p2p-net.js`). Fixed version; never auto-updates.

## Privacy

- All preferences, virtual stacks, and cumulative scoreboards stay strictly in your browser storage.
- On the official GitHub Pages URL only (when online and visible), a single privacy-friendly GoatCounter page view is counted for `/five-card-draw/` without sending query parameters, fragments, room codes, or gameplay data. Local previews and `offline.html` send zero analytics requests.
- The Help footer includes a low-key link to the unified feedback box (`https://peterkuo.github.io/webApps/feedback/`), opened only when you click it.

## Author

I write under the pen name **TaiOne**, which sounds like Taiwan. Hope you enjoy these free tools.

## Development & Verification

```sh
node tools/gen-icons.mjs          # regenerate PNG icons (180, 192, 512)
node tools/prepare-preview.mjs    # verify preview version and rebuild offline.html
node tools/preview.mjs 4173       # serve locally on http://127.0.0.1:4173
node tools/test-differential.mjs  # Gate 1: reference model differential tests
node tools/test-properties.mjs    # Gate 2: conservation, reshuffle, zero-peek & puzzles
node tools/calibrate-levels.mjs   # Gate 3: duplicate seat-rotation Lv.1–Lv.6 calibration
node tools/test-mutation.mjs      # Gate 4: 12 isolated P0/P1 mutants
node tools/test-crypto-p2p.mjs    # Gate 5: SRA 52/53 + private draw + P2P adversarial tests
node --test tools/verify.mjs      # Gate 6a: static, 18 locales, offline & SW checks
node tools/test-e2e-edge.mjs      # Gate 6b: headless Edge dual-viewport & P2P E2E
```
