// Gate 6b: Real Headless Edge CDP Dual-Viewport, Button Liveness & Dual-Tab P2P E2E (Five-Card Draw)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data); return;
      } catch { /* 404 */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'fcd-edge-'));
const debugPort = 9550 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-extensions',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

const openClients = [];
async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}
async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  openClients.push(c);
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane (Classic 5-player default) ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`(() => {
    const tbl = document.querySelector('.pane-table').getBoundingClientRect();
    const bar = document.querySelector('.topbar').getBoundingClientRect();
    const side = document.querySelector('.pane-side').getBoundingClientRect();
    const cardSvg = document.querySelector('#heroCards svg.pcard-svg')?.getBoundingClientRect();
    const cardBtn = document.querySelector('#heroCards .hero-card-btn')?.getBoundingClientRect();
    const hitEl = cardBtn ? document.elementFromPoint(cardBtn.left + cardBtn.width / 2, cardBtn.top + cardBtn.height * 0.75) : null;
    const evalTag = document.getElementById('evalStatusTag');
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      tableTop: Math.round(tbl.top),
      topbarTop: Math.round(bar.top),
      tableHeight: Math.round(tbl.height),
      tableWidth: Math.round(tbl.width),
      sideWidth: Math.round(side.width),
      topbarInRightCol: bar.left >= tbl.right - 2,
      heroCardW: cardSvg ? Math.round(cardSvg.width) : 0,
      heroCardHit: !!(hitEl && hitEl.closest('#heroCards .hero-card-btn')),
      evalTagIsButton: evalTag?.tagName === 'BUTTON',
      opponents: document.querySelectorAll('#seatsLayer .seat-node').length,
      heroCards: document.querySelectorAll('#heroCards svg.pcard-svg').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
      fbHref: document.getElementById('feedbackLink')?.getAttribute('href')
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.ok(Math.abs(dInfo.tableTop - dInfo.topbarTop) <= 2, `Table top (${dInfo.tableTop}) must align with topbar top (${dInfo.topbarTop})`);
  assert.equal(dInfo.topbarInRightCol, true, 'Topbar must be tucked inside right sidebar on desktop >= 960px');
  assert.ok(dInfo.tableHeight >= 760, `Desktop table must be full-height (got ${dInfo.tableHeight}px)`);
  assert.ok(dInfo.sideWidth >= 306 && dInfo.sideWidth <= 346, `Sidebar width out of 308-344px range: ${dInfo.sideWidth}px`);
  assert.ok(dInfo.heroCardW >= 72, `Desktop hero cards should scale up (got ${dInfo.heroCardW}px)`);
  assert.equal(dInfo.heroCardHit, true, 'Hero card lower area must pass elementFromPoint hit-test');
  const r163AndResizer = await desk.client.eval(`(() => {
    const langInHeader = !!document.querySelector('header #language');
    const langInHelp = !!document.querySelector('#helpDialog #language');
    const firstDlgId = document.querySelector('dialog')?.id;
    const resizer = document.getElementById('paneResizer');
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]').click();
    const darkTone = document.documentElement.dataset.themeTone;
    const darkCellBg = getComputedStyle(document.querySelector('#trackerMatrix .tm-cell')).backgroundColor;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    const widenedVal = Number(resizer.getAttribute('aria-valuenow'));
    resizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const resetVal = Number(resizer.getAttribute('aria-valuenow'));
    return { langInHeader, langInHelp, firstDlgId, darkTone, darkCellBg, widenedVal, resetVal, containerType: getComputedStyle(document.getElementById('paneSide')).containerType };
  })()`);
  assert.equal(r163AndResizer.langInHeader, false, 'R100: #language must not stay in header');
  assert.equal(r163AndResizer.langInHelp, true, 'R100: #language must reside inside #helpDialog');
  assert.equal(r163AndResizer.firstDlgId, 'helpDialog', 'R168: #helpDialog must be first <dialog>');
  assert.equal(r163AndResizer.darkTone, 'dark');
  assert.notEqual(r163AndResizer.darkCellBg, 'rgb(244, 241, 232)');
  assert.ok(r163AndResizer.widenedVal >= 400);
  assert.equal(r163AndResizer.resetVal, 344);
  assert.equal(r163AndResizer.containerType, 'inline-size');
  assert.equal(dInfo.evalTagIsButton, true, '#evalStatusTag must be a real <button>');
  assert.equal(dInfo.opponents, 4, 'Default 5-player table shows 4 opponents');
  assert.equal(dInfo.heroCards, 5, 'Deals 5 hole cards');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');
  assert.match(dInfo.fbHref, /^https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=five-card-draw/);

  // Load draw puzzle p1-pair-keep -> click card #2 to discard -> verify lifted badge "棄" + button updates!
  await desk.client.eval(`window.DrawApp.loadPuzzle('p1-pair-keep')`);
  await wait(200);
  const drawInit = await desk.client.eval(`document.getElementById('drawSubmitBtn').textContent`);
  assert.match(drawInit, /不換牌|Stand Pat/);
  await desk.client.eval(`document.querySelectorAll('#heroCards .hero-card-btn')[2].click()`);
  await desk.client.eval(`document.querySelectorAll('#heroCards .hero-card-btn')[3].click()`);
  await desk.client.eval(`document.querySelectorAll('#heroCards .hero-card-btn')[4].click()`);
  await wait(150);
  const dropUi = await desk.client.eval(`({
    badges: document.querySelectorAll('#heroCards .discard-badge').length,
    btnText: document.getElementById('drawSubmitBtn').textContent,
    selected: window.DrawApp.getState().selectedDiscards.length
  })`);
  assert.equal(dropUi.badges, 3);
  assert.equal(dropUi.selected, 3);
  assert.match(dropUi.btnText, /3/);

  // Toggle ◎ Eval -> auto-switches to Eval side tab, computes Exact Draw EV & shows keep/drop borders!
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(300);
  const evalCheck = await desk.client.eval(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    optCards: document.querySelectorAll('#evalBody .eval-opt-card').length,
    text: document.getElementById('evalBody').textContent,
    pillPressedOn: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillTextOn: document.getElementById('evalStatusTag').textContent
  })`);
  assert.equal(evalCheck.sideTab, 'eval', '◎ Eval must auto-switch to Eval tab');
  assert.ok(evalCheck.optCards >= 2, 'Draw EV panel must show top candidate draws');
  assert.match(evalCheck.text, /%/);
  assert.equal(evalCheck.pillPressedOn, 'true');
  // Click #evalStatusTag directly to toggle OFF and back ON!
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  const evalOffCheck = await desk.client.eval(`({
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    togglePressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag').textContent
  })`);
  assert.equal(evalOffCheck.pillPressed, 'false', '#evalStatusTag click must toggle eval OFF');
  assert.equal(evalOffCheck.togglePressed, 'false', '#evalToggleBtn must stay synced');
  assert.notEqual(evalOffCheck.pillText, evalCheck.pillTextOn, '#evalStatusTag label must change on toggle');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', '#evalStatusTag click must toggle eval back ON');

  // Switch to Cards tracker tab -> verify 4x13 = 52 cells + draw-count board!
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(150);
  const tmCheck = await desk.client.eval(`({
    cells: document.querySelectorAll('#trackerMatrix .tm-cell').length,
    dcRows: document.querySelectorAll('#drawCountsBoard .dc-row').length
  })`);
  assert.equal(tmCheck.cells, 52, 'Classic tracker must be 4x13 = 52 cells');
  assert.equal(tmCheck.dcRows, 2);

  // Submit draw -> verify discarded cards show as dead in matrix!
  await desk.client.eval(`document.getElementById('drawSubmitBtn').click()`);
  await wait(250);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#trackerMatrix .tm-cell.seen-dead').length`), 3, 'Own 3 discards must show as dead');

  // Load 2-7 Lowball puzzle p9 & Bug Joker p10 -> verify 53-cell Bug matrix row!
  await desk.client.eval(`window.DrawApp.loadPuzzle('p9-lowball-wheel-draw')`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.DrawApp.getState().gameMode`), 'deuce_to_seven');
  await desk.client.eval(`window.DrawApp.loadPuzzle('p10-joker-bug-five')`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#trackerMatrix .tm-cell').length`), 53, 'Bug mode must add JR cell (=53)');

  // Share dialog QR <svg> visible check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(200);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Postdraw Fold -> Result × close button -> Summary reopen -> Review -> Reopen -> Undo -> Forward
  await desk.client.eval(`window.DrawApp.loadPuzzle('p5-stand-pat-threat')`);
  await wait(150);
  await desk.client.eval(`document.getElementById('foldBtn').click()`);
  await wait(250);
  assert.equal(await desk.client.eval(`!document.getElementById('handResult').hidden`), true);
  assert.equal(await desk.client.eval(`(() => {
    const b = document.getElementById('resultCloseBtn');
    if (!b) return false;
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === b || b.contains(hit);
  })()`), true, '#resultCloseBtn must be visible and hit-testable');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('handResult').hidden`), true, '#resultCloseBtn must close result overlay');
  assert.equal(await desk.client.eval(`!document.getElementById('showResultBtn').hidden`), true);
  await desk.client.eval(`document.getElementById('showResultBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`!document.getElementById('handResult').hidden`), true);
  await desk.client.eval(`document.getElementById('resultReplayBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`!document.getElementById('showResultBtn').hidden`), true);
  await desk.client.eval(`document.getElementById('showResultBtn').click()`);
  await wait(120);
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`window.DrawApp.getState().redoCount`)) >= 1);
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);

  // DRAW5-RECORD v1 export & paste-import round-trip
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^DRAW5-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // Mode dialog Solo->Pass&Play auto-fills human seats & empty room code toast!
  await desk.client.eval(`document.getElementById('modeBtn').click()`);
  await wait(120);
  await desk.client.eval(`document.querySelector('#modeSegRow .seg-btn[data-mode="local"]').click()`);
  await wait(100);
  const humans = await desk.client.eval(`[...document.querySelectorAll('#seatConfigBox select')].filter(s => s.value === 'human').length`);
  assert.ok(humans >= 2, 'Solo -> Pass & Play must auto-fill human seats');
  await desk.client.eval(`document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();`);
  await wait(80);
  assert.match(await desk.client.eval(`document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || ''`), /連線大廳/);
  await desk.client.eval(`document.getElementById('joinRoomInput').value = ''; document.getElementById('joinRoomBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`document.getElementById('appToast').textContent`)).length > 0);
  await desk.client.eval(`document.getElementById('modeDialog').close()`);

  // Pass & Play curtain hides hero cards AND tracker hero marks
  await desk.client.eval(`window.DrawApp.startPassPlay(3)`);
  await wait(200);
  assert.equal(await desk.client.eval(`!document.getElementById('passCurtain').hidden`), true);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#trackerMatrix .tm-cell.seen-hero').length`), 0);
  await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);

  // ---- 2. Mobile 390x844 full-viewport (4 bottom tabs, preserving discard selection, 0px overflow!) ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);
  await mob.client.eval(`window.DrawApp.loadPuzzle('p1-pair-keep')`);
  await wait(200);
  await mob.client.eval(`document.querySelectorAll('#heroCards .hero-card-btn')[2].click()`);
  await wait(100);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  assert.equal(await mob.client.eval(`window.DrawApp.getState().selectedDiscards.length`), 1, 'Tab switch must keep discard selection');

  // Extreme RTL (ar) and longest word (de) mobile check
  for (const extLang of ['de', 'ar']) {
    const tTab = await openTab(url + '?lang=' + extLang);
    watchErrors(tTab.client, extLang);
    await tTab.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await wait(450);
    const ov = await tTab.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Extreme locale ${extLang} overflow: ${ov}px`);
  }

  // ---- 3. Dual-window same-browser P2P (Host + Guest Mental Poker SRA 52!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(400);
  await host.client.eval(`window.DrawApp.startLocalP2P({ isHost: true, roomCode: 'DR88', role: 'player' })`);
  await wait(550);
  await guest.client.eval(`window.DrawApp.startLocalP2P({ isHost: false, roomCode: 'DR88', role: 'player' })`);
  await wait(600);
  const p2pH = await host.client.eval(`window.DrawApp.getState()`);
  const p2pG = await guest.client.eval(`window.DrawApp.getState()`);
  assert.equal(p2pH.room, 'DR88');
  assert.equal(p2pG.room, 'DR88');
  assert.equal(p2pG.playerCount, 5);

  // ---- 4. Standalone offline.html (file://) smoke ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#heroCards svg.pcard-svg').length`), 5);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px table=${dInfo.tableWidth}x${dInfo.tableHeight} side=${dInfo.sideWidth} cardW=${dInfo.heroCardW}, mobile(390x844)=${mOv0}px, de/ar=0px, eval-btn-toggle=OK, result-x-close=OK, draw-lift+dead-matrix+53Bug=OK, curtain-hides-tracker=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, undo/fwd/io/summary=OK, p2p-dual-tab=OK, offline-file=OK, errors=0`);
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) c.close();
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}
