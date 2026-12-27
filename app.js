/*
 * Five-Card Draw Poker Application Controller (Pure JS, zero external dependencies).
 * Connects DrawCore, DrawAI, PokerCards, MentalPoker (SRA 52/53 w/ private draw replacement),
 * FiveCardDrawP2P, and QrEncode.
 * Implements desktop dual-pane, mobile 4-tab full-viewport, Pass & Play anti-peek curtain,
 * interactive card-discard selection, 4x13(+JR) tracker matrix + public draw-count range table,
 * exact draw EV eval, 10 classic puzzles, and DRAW5-RECORD v1 save/restore.
 * MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const Core = window.DrawCore;
  const AI = window.DrawAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.FiveCardDrawP2P;
  const Qr = window.QrEncode;
  const Locales = window.DrawLocales;
  const MESSAGES = Locales.messages;

  const STORAGE_KEY = 'five-card-draw:v1';
  const SCHEMA_VERSION = 1;

  // Safe browser storage wrapper (handles private mode / quota errors)
  function readStore() {
    try {
      const raw = window['local' + 'Storage'].getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function writeStore(obj) {
    try {
      window['local' + 'Storage'].setItem(STORAGE_KEY, JSON.stringify(Object.assign({ schemaVersion: SCHEMA_VERSION }, obj)));
    } catch { /* ignore quota / private mode */ }
  }

  function clearStore() {
    try {
      window['local' + 'Storage'].removeItem(STORAGE_KEY);
    } catch { /* ignore */ }
  }

  function safeCopyText(text) {
    return new Promise(resolve => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text).then(() => resolve(true), () => resolve(fallbackCopy(text)));
          return;
        }
      } catch { /* fallback below */ }
      resolve(fallbackCopy(text));
    });
  }

  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  const saved = readStore() || {};
  const ui = {
    langPref: typeof saved.langPref === 'string' ? saved.langPref : 'auto',
    lang: 'en',
    felt: ['pine', 'linen', 'navy', 'dark'].includes(saved.felt) ? saved.felt : 'pine',
    shellTheme: typeof saved.shellTheme === 'string' ? saved.shellTheme : 'warm',
    shellCustomColor: typeof saved.shellCustomColor === 'string' ? saved.shellCustomColor : '#e6dfd3',
    sideWidth: Number.isFinite(Number(saved.sideWidth)) ? Number(saved.sideWidth) : null,
    fourColor: Boolean(saved.fourColor),
    aiLevel: Math.max(1, Math.min(6, Number(saved.aiLevel) || 4)),
    mode: 'solo', // solo | local | p2p
    assistPolicy: ['off', 'all', 'seat0'].includes(saved.assistPolicy) ? saved.assistPolicy : 'off',
    evalOn: false,
    mobileTab: 'table',
    sideTab: 'tracker',
    draftBet: 40,
    selectedDiscards: new Set(),
    resultDismissed: false,
    curtainSeat: -1,
    activeViewerSeat: 0,
    isSpectator: false,
    roomCode: '',
    transport: null,
    isHost: false,
    p2pSeats: new Map(),
    p2pRoleSeat: 0,
    p2pCryptoOk: null,
    p2pWaitingLobby: false,
    p2pCanUndo: false,
    p2pSyncedSeq: -1,
    p2pSyncedHand: 0,
    p2pActionSeq: 0,
    pendingActionReq: null,
    pendingActionTimer: null,
    pendingUndoPeer: null,
    mpSession: null,
    carriedPot: 0,
    soloScores: (saved.soloScores && typeof saved.soloScores === 'object') ? saved.soloScores : {},
    multiScores: (saved.multiScores && typeof saved.multiScores === 'object') ? saved.multiScores : {},
    undoStack: [],
    redoStack: [],
    pendingUndoFromSeat: -1,
    aiTimer: null,
    toastTimer: null,
    resetConfirmTimer: null,
    modalModeDraft: 'solo',
    modalPresetDraft: 'classic',
    modalSeatsDraft: [],
    lastEvalDrawBest: null
  };

  let rules = Core.normalizeRules(saved.rules || Core.RULE_PRESETS.classic);
  let seatTemplates = Core.createSessionSeats(rules, Array.isArray(saved.seats) ? saved.seats : null);
  let state = null;
  let handCounter = 1;

  const $ = id => document.getElementById(id);
  const t = key => {
    const dict = MESSAGES[ui.lang] || MESSAGES.en;
    return dict[key] != null ? dict[key] : (MESSAGES.en[key] || key);
  };
  const fmtSigned = n => {
    const v = Core.cleanZero(Math.round(Number(n) || 0));
    return v > 0 ? '+' + v : String(v);
  };

  function persistPrefs() {
    writeStore({
      langPref: ui.langPref,
      felt: ui.felt,
      shellTheme: ui.shellTheme,
      shellCustomColor: ui.shellCustomColor,
      sideWidth: ui.sideWidth,
      fourColor: ui.fourColor,
      aiLevel: ui.aiLevel,
      assistPolicy: ui.assistPolicy,
      rules,
      seats: seatTemplates.map(s => ({ seat: s.seat, name: s.name, isAI: s.isAI, aiLevel: s.aiLevel, stack: s.stack, buyIn: s.buyIn })),
      soloScores: ui.soloScores,
      multiScores: ui.multiScores
    });
  }

  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch {
      el.hidden = false;
    }
    ui.toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch {
        el.hidden = true;
      }
    }, 1900);
  }

  function renderBoldText(el, str) {
    if (!el) return;
    el.replaceChildren();
    const parts = String(str || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        el.appendChild(strong);
      } else if (part) {
        el.appendChild(document.createTextNode(part));
      }
    }
  }

  function resolveInitialLang() {
    const params = new URLSearchParams(location.search);
    const qLang = params.get('lang');
    if (qLang && MESSAGES[qLang]) return qLang;
    if (ui.langPref !== 'auto' && MESSAGES[ui.langPref]) return ui.langPref;
    const navList = Array.isArray(navigator.languages) ? navigator.languages : [];
    return Locales.detectLanguage(navList, navigator.language);
  }

  function applyLanguage(langCode) {
    ui.lang = MESSAGES[langCode] ? langCode : 'en';
    document.documentElement.lang = ui.lang;
    document.documentElement.dir = ui.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const el of document.querySelectorAll('[data-text]')) {
      const k = el.dataset.text;
      if (k.startsWith('help') && k !== 'help') renderBoldText(el, t(k));
      else el.textContent = t(k);
    }

    const verEl = $('version');
    if (verEl) verEl.textContent = RELEASE + ' by TaiOne';
    const fbLink = $('feedbackLink');
    if (fbLink) {
      fbLink.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=five-card-draw&v=' +
        encodeURIComponent(RELEASE) + '&lang=' + encodeURIComponent(ui.lang));
    }

    const langSel = $('language');
    if (langSel) {
      langSel.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = t('autoDetect');
      langSel.appendChild(autoOpt);
      for (const code of Object.keys(MESSAGES)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = Locales.LANG_NAMES[code] || code;
        langSel.appendChild(opt);
      }
      langSel.value = ui.langPref;
    }

    const lvlSel = $('levelSelect');
    if (lvlSel) {
      lvlSel.replaceChildren();
      for (let l = 1; l <= 6; l++) {
        const opt = document.createElement('option');
        opt.value = String(l);
        opt.textContent = 'Lv.' + l;
        lvlSel.appendChild(opt);
      }
      lvlSel.value = String(ui.aiLevel);
    }
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const lbl = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (lbl) { btn.setAttribute('aria-label', lbl); btn.title = lbl; }
    });
    const shellGrp = $('helpShellSwatches');
    if (shellGrp) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customInp = $('helpShellColor');
    if (customInp) customInp.setAttribute('aria-label', t('shellCustom'));
    const customWrap = customInp && customInp.closest('.shell-swatch-custom');
    if (customWrap) customWrap.title = t('shellCustom');
    const resizer = $('paneResizer');
    if (resizer) resizer.setAttribute('aria-label', t('resizeSidebar'));

    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = ui.shellTheme || 'warm';
    const customHex = parseHexColor(ui.shellCustomColor) ? ui.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
  }
  function trackerSuitColor(suit) {
    if (ui.fourColor) {
      return ['var(--suit-club)', 'var(--suit-diamond)', 'var(--suit-red)', 'var(--suit-black)'][suit];
    }
    return suit === 1 || suit === 2 ? 'var(--suit-red)' : 'var(--suit-black)';
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = ui.felt;
    const f1 = $('feltSelect'), f2 = $('helpFeltSelect');
    if (f1) f1.value = ui.felt;
    if (f2) f2.value = ui.felt;
    const c1 = $('fourColorToggle'), c2 = $('helpFourColor');
    if (c1) c1.checked = ui.fourColor;
    if (c2) c2.checked = ui.fourColor;
    applyShellTheme();
  }

  function clearAiTimer() {
    if (ui.aiTimer) { clearTimeout(ui.aiTimer); ui.aiTimer = null; }
  }

  function clearPendingAction() {
    if (ui.pendingActionTimer) { clearTimeout(ui.pendingActionTimer); ui.pendingActionTimer = null; }
    ui.pendingActionReq = null;
  }

  function cleanup(opts) {
    const o = opts || {};
    clearAiTimer();
    clearPendingAction();
    if (o.resetConfirm && ui.resetConfirmTimer) {
      clearTimeout(ui.resetConfirmTimer);
      ui.resetConfirmTimer = null;
    }
    if (o.p2p) {
      if (ui.transport) {
        if (o.handoverToAi && typeof ui.transport.leaveVoluntarily === 'function') ui.transport.leaveVoluntarily();
        else ui.transport.close();
        ui.transport = null;
      }
      ui.p2pSeats.clear();
      ui.mpSession = null;
      ui.p2pCryptoOk = null;
      ui.p2pWaitingLobby = false;
      ui.p2pCanUndo = false;
      ui.p2pSyncedSeq = -1;
      ui.p2pSyncedHand = 0;
      ui.pendingUndoPeer = null;
      ui.isHost = false;
      ui.isSpectator = false;
      ui.roomCode = '';
      if ($('p2pLeaveRow')) $('p2pLeaveRow').hidden = true;
      if ($('p2pRoomInfo')) $('p2pRoomInfo').hidden = true;
      if ($('p2pStartDealBtn')) $('p2pStartDealBtn').hidden = true;
      if (o.resetSeatsToAi) seatTemplates.forEach((s, i) => { if (i > 0) s.isAI = true; });
    }
  }

  function currentViewerSeat() {
    if (ui.isSpectator) return -1;
    if (ui.mode === 'p2p') return ui.p2pRoleSeat;
    if (ui.mode === 'local') return ui.activeViewerSeat;
    return 0;
  }

  function canUseEval(seat) {
    if (ui.isSpectator) return false;
    if (ui.mode === 'solo' || (state && state.puzzleId)) return true;
    if (ui.assistPolicy === 'all') return true;
    if (ui.assistPolicy === 'seat0' && seat === 0) return true;
    return false;
  }

  function syncDraftBetBounds(legal) {
    const slider = $('betSlider'), num = $('betInput');
    if (!slider || !num) return;
    if (!legal || (!legal.canBet && !legal.canRaise)) {
      slider.disabled = true; num.disabled = true; return;
    }
    slider.disabled = legal.isFixedLimit;
    num.disabled = legal.isFixedLimit;
    slider.min = String(legal.minTo);
    slider.max = String(legal.maxTo);
    slider.step = String(Math.max(1, Math.min(10, state.sb)));
    num.min = String(legal.minTo);
    num.max = String(legal.maxTo);
    const clamped = Math.max(legal.minTo, Math.min(legal.maxTo, Math.round(ui.draftBet || legal.minTo)));
    ui.draftBet = clamped;
    slider.value = String(clamped);
    num.value = String(clamped);
  }

  function renderCardHTML(id, opts) {
    return Cards.renderCardSVG(id, Object.assign({ fourColor: ui.fourColor }, opts || {}));
  }

  function phaseLabel(ph) {
    if (ph === 'predraw') return t('phasePredraw');
    if (ph === 'draw') return t('phaseDraw');
    if (ph === 'postdraw') return t('phasePostdraw');
    if (ph === 'showdown') return t('phaseShowdown');
    return String(ph || '').toUpperCase();
  }

  function actionLabel(act, amt) {
    if (!act) return '';
    if (act === 'fold') return t('fold');
    if (act === 'check') return t('check');
    if (act === 'call') return t('call') + (amt ? ' ' + amt : '');
    if (act === 'bet') return t('bet') + (amt ? ' ' + amt : '');
    if (act === 'raise') return t('raise') + (amt ? ' ' + amt : '');
    if (act === 'allin') return t('allIn') + (amt ? ' ' + amt : '');
    if (act === 'pat') return t('patBadge');
    if (act === 'draw') return t('drewBadge').replace('{n}', String(amt || 0));
    if (act === 'sb') return 'SB ' + (amt || '');
    if (act === 'bb') return 'BB ' + (amt || '');
    if (act === 'ante') return 'Ante ' + (amt || '');
    if (act === 'carry') return t('carryPotLabel') + ' ' + (amt || '');
    if (act === 'refund') return 'Refund ' + (amt || '');
    if (act === 'pass_out') return t('passedOutTitle');
    if (act === 'out') return 'Out';
    return act;
  }

  function formatHandSummary(ev) {
    if (!ev) return '';
    if (ev.isLow27 && ev.lowLabel) return ev.lowLabel;
    return t(ev.catKey);
  }

  function buildOpponentPositions(count) {
    if (count === 1) return [[50, 17]];
    if (count === 2) return [[24, 24], [76, 24]];
    if (count === 3) return [[17, 48], [50, 15], [83, 48]];
    if (count === 4) return [[16, 52], [32, 16], [68, 16], [84, 52]];
    return [[14, 56], [24, 19], [50, 13], [76, 19], [86, 56]];
  }

  function renderSeats(vs, viewerSeat) {
    const layer = $('seatsLayer');
    if (!layer) return;
    const opps = [];
    const n = vs.players.length;
    const anchor = viewerSeat >= 0 ? viewerSeat : 0;
    for (let step = 1; step < n; step++) opps.push(vs.players[(anchor + step) % n]);
    if (viewerSeat < 0 && vs.players[0]) opps.unshift(vs.players[0]);
    layer.className = 'seats-layer count-' + opps.length;
    const coords = buildOpponentPositions(opps.length);
    const winSeats = new Set((vs.winners || []).map(w => w.seat));

    layer.replaceChildren();
    opps.forEach((p, idx) => {
      const node = document.createElement('div');
      node.className = 'seat-node';
      if (vs.turn === p.seat && !vs.ended) node.classList.add('active-turn');
      if (p.folded) node.classList.add('folded');
      if (winSeats.has(p.seat)) node.classList.add('winner');
      const [lx, ly] = coords[idx] || [50, 20];
      node.style.left = lx + '%';
      node.style.top = ly + '%';

      const chip = document.createElement('div');
      chip.className = 'seat-chip';

      const top = document.createElement('div');
      top.className = 'seat-top-line';
      if (vs.btnSeat === p.seat) {
        const bp = document.createElement('span'); bp.className = 'pos-pill btn-pill'; bp.textContent = 'BTN'; top.appendChild(bp);
      } else if (vs.sbSeat === p.seat) {
        const sp = document.createElement('span'); sp.className = 'pos-pill sb-pill'; sp.textContent = 'SB'; top.appendChild(sp);
      } else if (vs.bbSeat === p.seat) {
        const bbp = document.createElement('span'); bbp.className = 'pos-pill bb-pill'; bbp.textContent = 'BB'; top.appendChild(bbp);
      }
      const nm = document.createElement('span'); nm.className = 'seat-name'; nm.textContent = p.name; top.appendChild(nm);
      if (vs.openerSeat === p.seat) {
        const op = document.createElement('span'); op.className = 'pos-pill open-pill'; op.textContent = t('openerBadge'); top.appendChild(op);
      }

      const meta = document.createElement('div');
      meta.className = 'seat-meta-line';
      const stk = document.createElement('span'); stk.className = 'seat-stack'; stk.dir = 'ltr'; stk.textContent = String(p.stack);
      meta.appendChild(stk);
      if (p.drawCount !== null && !p.folded) {
        const dc = document.createElement('span');
        dc.className = 'pos-pill draw-pill' + (p.drawCount === 0 ? ' pat' : '');
        dc.textContent = p.drawCount === 0 ? t('patBadge') : t('drewBadge').replace('{n}', String(p.drawCount));
        meta.appendChild(dc);
      } else if (p.lastAction) {
        const actEl = document.createElement('span');
        actEl.className = 'seat-act' + (p.lastAction === 'allin' ? ' allin' : '');
        actEl.textContent = actionLabel(p.lastAction, p.lastActionAmt);
        meta.appendChild(actEl);
      }

      const handRow = document.createElement('div');
      const showHand = (p.revealed && Array.isArray(p.hand) && p.hand.length === 5 && ui.curtainSeat < 0);
      handRow.className = 'seat-hand-row' + (showHand ? ' revealed' : '');
      if (showHand) {
        handRow.innerHTML = p.hand.map(c => renderCardHTML(c, { compact: true })).join('');
      } else if (!p.folded) {
        const cnt = p.handCount || 5;
        let backs = '';
        for (let k = 0; k < cnt; k++) backs += renderCardHTML(-1, { faceDown: true });
        handRow.innerHTML = backs;
      }

      chip.append(top, meta, handRow);
      node.appendChild(chip);

      if (p.streetBet > 0) {
        const sbBet = document.createElement('span');
        sbBet.className = 'seat-bet-pill';
        sbBet.dir = 'ltr';
        sbBet.textContent = String(p.streetBet);
        node.appendChild(sbBet);
      }
      layer.appendChild(node);
    });
  }

  function renderHero(vs, viewerSeat) {
    const heroBox = $('heroCards');
    const infoEl = $('selfInfo');
    const handBadge = $('selfHandBadge');
    const btnBadge = $('selfBtnBadge');
    const drawPill = $('selfDrawPill');
    const gatePill = $('openGatePill');
    const rebuyBtn = $('rebuyBtn');
    const showResBtn = $('showResultBtn');
    if (!heroBox || !infoEl) return;

    const p = viewerSeat >= 0 ? vs.players[viewerSeat] : null;
    if (showResBtn) showResBtn.hidden = !(state.ended && ui.resultDismissed);
    if (rebuyBtn) rebuyBtn.hidden = !(p && state.ended && p.stack <= 0 && ui.mode !== 'p2p');

    if (!p) {
      infoEl.textContent = t('modeSpectate');
      if (btnBadge) btnBadge.hidden = true;
      if (drawPill) drawPill.hidden = true;
      if (gatePill) gatePill.hidden = true;
      if (handBadge) handBadge.hidden = true;
      heroBox.replaceChildren();
      return;
    }

    infoEl.replaceChildren();
    const nm = document.createElement('span'); nm.textContent = p.name;
    const sep = document.createElement('span'); sep.textContent = ' · ';
    const stk = document.createElement('strong'); stk.dir = 'ltr'; stk.textContent = String(p.stack);
    infoEl.append(nm, sep, stk);

    if (btnBadge) {
      if (vs.btnSeat === viewerSeat) { btnBadge.hidden = false; btnBadge.textContent = 'BTN'; btnBadge.className = 'pos-pill btn-pill'; }
      else if (vs.sbSeat === viewerSeat) { btnBadge.hidden = false; btnBadge.textContent = 'SB'; btnBadge.className = 'pos-pill sb-pill'; }
      else if (vs.bbSeat === viewerSeat) { btnBadge.hidden = false; btnBadge.textContent = 'BB'; btnBadge.className = 'pos-pill bb-pill'; }
      else btnBadge.hidden = true;
    }
    if (drawPill) {
      if (p.drawCount !== null) {
        drawPill.hidden = false;
        drawPill.className = 'pos-pill draw-pill' + (p.drawCount === 0 ? ' pat' : '');
        drawPill.textContent = p.drawCount === 0 ? t('patBadge') : t('drewBadge').replace('{n}', String(p.drawCount));
      } else drawPill.hidden = true;
    }
    if (gatePill) {
      const showGate = !state.ended && vs.turn === viewerSeat && vs.legal && vs.legal.mustHaveJacksToOpen && !vs.legal.canOpen;
      gatePill.hidden = !showGate;
      if (showGate) gatePill.textContent = t('needJacksGate');
    }

    const hideForCurtain = ui.curtainSeat >= 0;
    const isMyDrawTurn = !state.ended && !ui.isSpectator && !hideForCurtain && !ui.p2pWaitingLobby && vs.phase === 'draw' && vs.turn === viewerSeat;
    const evalAllowed = ui.evalOn && canUseEval(viewerSeat) && !hideForCurtain && isMyDrawTurn && Array.isArray(ui.lastEvalDrawBest);
    const evalDropSet = evalAllowed ? new Set(ui.lastEvalDrawBest) : null;
    const newlyDrawnSet = ((vs.phase === 'postdraw' || vs.phase === 'showdown') && Array.isArray(p.drawn) && p.drawn.length > 0)
      ? new Set(p.drawn) : null;

    heroBox.replaceChildren();
    if (!hideForCurtain && Array.isArray(p.hand) && p.hand.length > 0) {
      p.hand.forEach((cid, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hero-card-btn';
        btn.disabled = !isMyDrawTurn;
        const isDropped = isMyDrawTurn && ui.selectedDiscards.has(idx);
        const isNew = Boolean(newlyDrawnSet && newlyDrawnSet.has(cid));
        if (isDropped) btn.classList.add('discard-selected');
        if (isNew) btn.classList.add('card-new');
        if (evalDropSet) btn.classList.add(evalDropSet.has(idx) ? 'eval-drop' : 'eval-keep');
        btn.setAttribute('aria-label', Cards.cardLabel(cid) + (isDropped ? ' (' + t('discardBadge') + ')' : ''));
        btn.setAttribute('aria-pressed', String(isDropped));
        btn.innerHTML = renderCardHTML(cid, { selected: isDropped });
        if (isDropped) {
          const badge = document.createElement('span');
          badge.className = 'discard-badge';
          badge.textContent = t('discardBadge');
          btn.appendChild(badge);
        } else if (isNew) {
          const badge = document.createElement('span');
          badge.className = 'new-card-badge';
          badge.textContent = t('newCardBadge');
          btn.appendChild(badge);
        } else if (evalDropSet && !evalDropSet.has(idx)) {
          const dot = document.createElement('span');
          dot.className = 'keep-dot';
          dot.textContent = t('keepBadge');
          btn.appendChild(dot);
        }
        btn.onclick = () => toggleDiscardCard(idx);
        heroBox.appendChild(btn);
      });
    } else if (p.handCount > 0 || (p.hand && p.hand.length > 0)) {
      for (let k = 0; k < 5; k++) {
        const sp = document.createElement('span');
        sp.className = 'hero-card-btn';
        sp.innerHTML = renderCardHTML(-1, { faceDown: true });
        heroBox.appendChild(sp);
      }
    }

    if (handBadge) {
      if (!hideForCurtain && !p.folded && Array.isArray(p.hand) && p.hand.length === 5) {
        const ev = Core.evaluateHand(p.hand, vs.rules);
        handBadge.textContent = formatHandSummary(ev);
        handBadge.hidden = !ev;
      } else handBadge.hidden = true;
    }
  }

  function toggleDiscardCard(idx) {
    if (!state || state.ended || state.phase !== 'draw' || ui.curtainSeat >= 0 || ui.isSpectator) return;
    const viewerSeat = currentViewerSeat();
    if (viewerSeat !== state.turn) return;
    const me = state.players[viewerSeat];
    if (!me) return;

    if (ui.selectedDiscards.has(idx)) {
      ui.selectedDiscards.delete(idx);
    } else {
      const nextList = [...ui.selectedDiscards, idx];
      const maxD = Core.maxDrawAllowed(me.hand, state.rules);
      if (nextList.length > maxD) {
        showToast(t('maxDrawToast') + ' (' + maxD + ')');
        return;
      }
      if (state.rules.maxDrawMode === '3ace' && nextList.length === 4) {
        const check = Core.validateDiscardIndices(me.hand, nextList, state.rules);
        if (!check.ok) {
          showToast(t('aceDrawToast'));
          return;
        }
      }
      ui.selectedDiscards.add(idx);
    }
    renderAll();
  }

  // Always update shared toolbar buttons BEFORE any early return!
  function renderActionButtons(vs, viewerSeat) {
    const canUndo = ui.undoStack.length > 0 && ui.mode !== 'p2p' && !ui.isSpectator;
    const canUndoP2P = ui.mode === 'p2p' && !ui.isSpectator && !state.ended && !ui.p2pWaitingLobby && (ui.isHost ? ui.undoStack.length > 0 : ui.p2pCanUndo);
    const canRedo = ui.redoStack.length > 0 && !ui.isSpectator && ui.mode !== 'p2p';
    for (const id of ['undoBtn', 'mUndoBtn']) {
      const el = $(id);
      if (el) el.disabled = !(canUndo || canUndoP2P);
    }
    const redoEl = $('redoBtn');
    if (redoEl) redoEl.disabled = !canRedo;
    const evalEl = $('evalToggleBtn'), mEvalEl = $('mEvalBtn');
    if (evalEl) evalEl.setAttribute('aria-pressed', String(ui.evalOn));
    if (mEvalEl) mEvalEl.setAttribute('aria-pressed', String(ui.evalOn));

    const drawBox = $('drawControls');
    const betBox = $('betControls');
    const qRow = betBox ? betBox.querySelector('.quick-bet-row') : null;
    const sRow = betBox ? betBox.querySelector('.slider-row') : null;
    const foldBtn = $('foldBtn');
    const callBtn = $('callCheckBtn');
    const raiseBtn = $('raiseBetBtn');
    const allInBtn = $('betAllInBtn');
    const qBtns = [$('betThirdBtn'), $('betHalfBtn'), $('betPotBtn'), allInBtn];
    const clearBtn = $('clearDiscardBtn');
    const drawSubBtn = $('drawSubmitBtn');

    const disableAllBet = () => {
      if (qRow) qRow.hidden = Boolean(vs && vs.rules && vs.rules.limitType === 'fixed');
      if (sRow) sRow.hidden = Boolean(vs && vs.rules && vs.rules.limitType === 'fixed');
      if (foldBtn) foldBtn.disabled = true;
      if (callBtn) { callBtn.disabled = true; callBtn.textContent = t('check'); }
      if (raiseBtn) { raiseBtn.disabled = true; raiseBtn.textContent = t('bet'); }
      for (const b of qBtns) if (b) b.disabled = true;
      if (allInBtn) allInBtn.textContent = t('allIn');
      syncDraftBetBounds(null);
    };

    if (!state || state.ended || ui.curtainSeat >= 0 || ui.isSpectator || ui.p2pWaitingLobby || viewerSeat !== state.turn) {
      if (drawBox) drawBox.hidden = true;
      if (betBox) betBox.hidden = false;
      disableAllBet();
      return;
    }

    const legal = vs.legal;
    if (!legal) {
      if (drawBox) drawBox.hidden = true;
      if (betBox) betBox.hidden = false;
      disableAllBet();
      return;
    }

    if (vs.phase === 'draw') {
      if (betBox) betBox.hidden = true;
      if (drawBox) drawBox.hidden = false;
      const cnt = ui.selectedDiscards.size;
      if (clearBtn) clearBtn.disabled = cnt === 0;
      if (drawSubBtn) {
        drawSubBtn.disabled = false;
        drawSubBtn.textContent = cnt === 0 ? t('standPatBtn') : t('drawNBtn').replace('{n}', String(cnt));
      }
      return;
    }

    if (drawBox) drawBox.hidden = true;
    if (betBox) betBox.hidden = false;
    if (qRow) qRow.hidden = legal.isFixedLimit;
    if (sRow) sRow.hidden = legal.isFixedLimit;
    syncDraftBetBounds(legal);

    if (foldBtn) foldBtn.disabled = !legal.canFold;
    if (callBtn) {
      if (legal.canCheck) { callBtn.disabled = false; callBtn.textContent = t('check'); }
      else if (legal.canCall) { callBtn.disabled = false; callBtn.textContent = t('call') + ' ' + legal.callAmt; }
      else { callBtn.disabled = true; callBtn.textContent = t('check'); }
    }
    const canActRaise = legal.canBet || legal.canRaise;
    if (raiseBtn) {
      raiseBtn.disabled = !canActRaise;
      if (canActRaise) {
        const lbl = legal.canBet ? t('bet') : t('raise');
        raiseBtn.textContent = lbl + ' ' + ui.draftBet;
      } else {
        raiseBtn.textContent = legal.mustHaveJacksToOpen && !legal.canOpen ? t('needJacksGate') : t('bet');
      }
    }
    const isPotCapped = vs.rules.limitType === 'pot' && legal.maxTo < legal.allInTo;
    for (const b of qBtns) {
      if (!b) continue;
      if (b === allInBtn) {
        b.textContent = isPotCapped ? t('potMax') : t('allIn');
        b.disabled = !canActRaise || legal.isFixedLimit || isPotCapped;
      } else {
        b.disabled = !canActRaise || legal.isFixedLimit;
      }
    }
  }

  function renderTrackerMatrix(vs, viewerSeat) {
    const dcBoard = $('drawCountsBoard');
    const mat = $('trackerMatrix');
    const countEl = $('liveDeckCount');
    if (!mat) return;

    // 1. Public Draw-Count Range Table
    if (dcBoard) {
      dcBoard.replaceChildren();
      for (const p of vs.players) {
        const row = document.createElement('div');
        row.className = 'dc-row' + (p.folded ? ' folded' : '');
        const left = document.createElement('div');
        left.className = 'dc-left';
        const nm = document.createElement('span'); nm.className = 'dc-name'; nm.textContent = p.name;
        const badge = document.createElement('span');
        badge.className = 'dc-badge' + (p.drawCount === 0 ? ' pat' : '');
        badge.textContent = p.folded ? t('fold')
          : p.drawCount === null ? '—'
          : p.drawCount === 0 ? t('patBadge')
          : t('drewBadge').replace('{n}', String(p.drawCount));
        left.append(nm, badge);
        const rng = document.createElement('span');
        rng.className = 'dc-range';
        rng.textContent = p.folded ? '' : t(AI.interpretDrawRange(p.drawCount, vs.rules.gameMode));
        row.append(left, rng);
        dcBoard.appendChild(row);
      }
    }

    // 2. 4x13 (+JR Bug) Personal Knowledge Matrix (Strictly zero-peek under curtain!)
    const hideHero = ui.curtainSeat >= 0 || ui.isSpectator;
    const handSet = new Set();
    const drawnSet = new Set();
    const deadSet = new Set();
    const shownSet = new Set();

    const me = (!hideHero && viewerSeat >= 0) ? vs.players[viewerSeat] : null;
    if (me) {
      if (Array.isArray(me.hand)) for (const c of me.hand) handSet.add(c);
      if (Array.isArray(me.drawn)) for (const c of me.drawn) drawnSet.add(c);
      if (Array.isArray(me.discards)) for (const c of me.discards) deadSet.add(c);
    }
    for (const p of vs.players) {
      if (!hideHero && p.seat !== viewerSeat && p.revealed && Array.isArray(p.hand)) {
        for (const c of p.hand) shownSet.add(c);
      }
    }

    const totalDeck = Core.deckSizeOf(vs.rules);
    const seenTotal = new Set([...handSet, ...deadSet, ...shownSet]).size;
    if (countEl) countEl.textContent = (totalDeck - seenTotal) + '/' + totalDeck;

    const faces = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0]; // 2..K, A
    mat.replaceChildren();
    for (const s of [3, 2, 0, 1]) {
      const row = document.createElement('div');
      row.className = 'tm-row';
      const sLbl = document.createElement('span');
      sLbl.className = 'tm-suit';
      sLbl.textContent = Cards.SUIT_SYMBOLS[s];
      sLbl.style.color = trackerSuitColor(s);
      row.appendChild(sLbl);
      for (const f of faces) {
        const cid = Cards.makeCard(s, f);
        const cell = document.createElement('span');
        cell.className = 'tm-cell';
        cell.textContent = Cards.FACE_LABELS[f];
        if (drawnSet.has(cid)) cell.classList.add('seen-drawn');
        else if (handSet.has(cid)) cell.classList.add('seen-hero');
        else if (deadSet.has(cid)) cell.classList.add('seen-dead');
        else if (shownSet.has(cid)) cell.classList.add('seen-shown');
        row.appendChild(cell);
      }
      mat.appendChild(row);
    }
    if (vs.rules.jokerBug) {
      const bRow = document.createElement('div');
      bRow.className = 'tm-bug-row';
      const cell = document.createElement('span');
      cell.className = 'tm-cell';
      cell.style.width = '54px';
      cell.textContent = '★JR';
      if (drawnSet.has(Core.JOKER_RED)) cell.classList.add('seen-drawn');
      else if (handSet.has(Core.JOKER_RED)) cell.classList.add('seen-hero');
      else if (deadSet.has(Core.JOKER_RED)) cell.classList.add('seen-dead');
      else if (shownSet.has(Core.JOKER_RED)) cell.classList.add('seen-shown');
      const note = document.createElement('span');
      note.textContent = t('bugJokerLabel');
      bRow.append(cell, note);
      mat.appendChild(bRow);
    }
  }

  function renderLog(vs) {
    const log = $('actionLog');
    if (!log) return;
    log.replaceChildren();
    let lastPhase = '';
    for (const h of vs.history) {
      if (h.phase !== lastPhase) {
        lastPhase = h.phase;
        const sh = document.createElement('li');
        sh.className = 'log-phase';
        sh.textContent = phaseLabel(lastPhase);
        log.appendChild(sh);
      }
      const li = document.createElement('li');
      const pname = h.seat >= 0 && vs.players[h.seat] ? vs.players[h.seat].name : '';
      li.textContent = (pname ? pname + ': ' : '') + actionLabel(h.action, h.amount);
      log.appendChild(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderScoreboard(vs) {
    const grid = $('scoreboardGrid');
    const note = $('scoreScopeNote');
    if (!grid) return;
    grid.replaceChildren();
    const bucket = ui.mode === 'solo' ? ui.soloScores : ui.multiScores;
    for (const p of vs.players) {
      const cell = document.createElement('div'); cell.className = 'sb-cell';
      const nm = document.createElement('span'); nm.className = 'sb-name'; nm.textContent = p.name;
      const rec = bucket[p.name] || { net: 0 };
      const net = Core.cleanZero(Number(rec.net) || 0);
      const val = document.createElement('span');
      val.className = 'sb-net' + (net > 0 ? ' pos' : net < 0 ? ' neg' : '');
      val.dir = 'ltr';
      val.textContent = fmtSigned(net);
      cell.append(nm, val);
      grid.appendChild(cell);
    }
    if (note) note.textContent = ui.mode === 'solo' ? t('modeSolo') : (ui.mode === 'local' ? t('modeLocal') : t('modeP2P'));
  }

  function formatProbsSummary(probs, isLow27) {
    const pct = v => (v * 100).toFixed(1) + '%';
    if (isLow27) {
      return `7L ${pct(probs.low7)} · 8L ${pct(probs.low8)} · 9L ${pct(probs.low9)} · 10L ${pct(probs.low10)} · Bad ${pct(probs.pairOrWorse)}`;
    }
    return `2P ${pct(probs.twoPair)} · 3K ${pct(probs.trips)} · ST ${pct(probs.straight)} · FL ${pct(probs.flush)} · FH ${pct(probs.fullHouse)} · 4K+ ${pct(probs.quadsPlus)}`;
  }

  function renderEval(vs, viewerSeat) {
    const body = $('evalBody');
    const pill = $('evalStatusTag');
    const mobBar = $('mobileEvalBar');
    ui.lastEvalDrawBest = null;
    if (!body || !pill) return;

    const allowed = canUseEval(viewerSeat);
    pill.textContent = ui.evalOn ? t('evalOn') : t('evalOff');
    pill.setAttribute('aria-pressed', String(ui.evalOn));
    pill.classList.toggle('on', ui.evalOn);
    pill.disabled = !allowed && !ui.evalOn;
    if (!ui.evalOn || !allowed || ui.curtainSeat >= 0 || ui.p2pWaitingLobby || state.ended || viewerSeat < 0) {
      if (mobBar) mobBar.hidden = true;
      if (!ui.evalOn) {
        body.replaceChildren();
        const p = document.createElement('p');
        p.className = 'eval-empty';
        p.textContent = t('evalPrompt');
        body.appendChild(p);
      }
      return;
    }
    const ev = AI.evaluateVisible(vs, viewerSeat, ui.aiLevel);
    if (!ev) return;

    body.replaceChildren();
    if (ev.mode === 'draw') {
      ui.lastEvalDrawBest = ev.bestDiscard;
      const isLow27 = vs.rules.gameMode === 'deuce_to_seven';
      const best = ev.drawOptions[0];
      if (mobBar && best) {
        mobBar.hidden = false;
        mobBar.textContent = '◎ ' + (best.drawCount === 0 ? t('standPatBtn') : t('drawNBtn').replace('{n}', String(best.drawCount)));
      }
      ev.drawOptions.forEach((opt, i) => {
        const card = document.createElement('div');
        card.className = 'eval-opt-card' + (i === 0 ? ' best' : '');
        const head = document.createElement('div');
        head.className = 'eval-opt-head';
        const lbl = opt.drawCount === 0
          ? t('standPatBtn')
          : (t('keepBadge') + ': ' + opt.keptCards.map(Cards.cardLabel).join(' ') + ' → ' + t('drawNBtn').replace('{n}', String(opt.drawCount)));
        const tag = document.createElement('span');
        tag.textContent = (i === 0 ? '★ ' : '') + lbl;
        const evNum = document.createElement('span');
        evNum.dir = 'ltr';
        if (isLow27) {
          const low9Pct = (((opt.probs.low7 || 0) + (opt.probs.low8 || 0) + (opt.probs.low9 || 0)) * 100).toFixed(1) + '%';
          evNum.textContent = (opt.exact ? '' : '~') + t('evalLow9Plus') + ' ' + low9Pct;
        } else {
          const twoPairPlus = (((opt.probs.twoPair || 0) + (opt.probs.trips || 0) + (opt.probs.straight || 0) +
            (opt.probs.flush || 0) + (opt.probs.fullHouse || 0) + (opt.probs.quadsPlus || 0)) * 100).toFixed(1) + '%';
          evNum.textContent = (opt.exact ? '' : '~') + t('evalTwoPairPlus') + ' ' + twoPairPlus;
        }
        head.append(tag, evNum);
        const pr = document.createElement('div');
        pr.className = 'eval-probs';
        pr.dir = 'ltr';
        pr.textContent = formatProbsSummary(opt.probs, isLow27);
        card.append(head, pr);
        body.appendChild(card);
      });
    } else {
      const eqPct = Math.round(ev.equity * 100);
      const calPct = Math.round(ev.calibratedWinRate * 100);
      const poPct = Math.round(ev.potOdds * 100);
      const recTxt = actionLabel(ev.recommended.action, ev.recommended.amount);
      if (mobBar) {
        mobBar.hidden = false;
        mobBar.textContent = '◎ ' + eqPct + '% · ' + recTxt;
      }
      const recBox = document.createElement('div');
      recBox.className = 'eval-rec-box';
      const st = document.createElement('strong'); st.textContent = recTxt;
      recBox.append(document.createTextNode('◎ '), st);
      body.appendChild(recBox);

      const grid = document.createElement('div');
      grid.className = 'eval-grid';
      const addStat = (label, val) => {
        const d = document.createElement('div'); d.className = 'eval-stat';
        const sm = document.createElement('small'); sm.textContent = label;
        const sv = document.createElement('strong'); sv.dir = 'ltr'; sv.textContent = val;
        d.append(sm, sv); grid.appendChild(d);
      };
      addStat(t('evalEquity'), eqPct + '%');
      addStat(t('evalVsLv') + ev.opponentLevel, calPct + '%');
      addStat(t('evalPotOdds'), poPct + '%');
      if (ev.curHand) addStat(t('evalCurrentHand'), formatHandSummary(ev.curHand));
      if (ev.callAmt > 0) addStat(t('evalEvCall'), fmtSigned(ev.evCall));
      body.appendChild(grid);
    }

    if (Array.isArray(ev.threats) && ev.threats.length > 0) {
      const tList = document.createElement('div');
      tList.className = 'eval-threat-list';
      for (const th of ev.threats) {
        const item = document.createElement('div'); item.className = 'eval-threat-item';
        const nm = document.createElement('span');
        nm.textContent = th.name + (th.drawCount != null ? ' (' + (th.drawCount === 0 ? t('patBadge') : t('drewBadge').replace('{n}', String(th.drawCount))) + ')' : '');
        const lbl = document.createElement('strong'); lbl.textContent = t(th.rangeKey);
        item.append(nm, lbl);
        tList.appendChild(item);
      }
      body.appendChild(tList);
    }
  }

  function renderResult(vs) {
    const overlay = $('handResult');
    if (!overlay) return;
    if (!state.ended || ui.resultDismissed) { overlay.hidden = true; return; }
    overlay.hidden = false;
    const head = $('resultHeadline');
    const sub = $('resultSub');
    const cryptoEl = $('resultCrypto');
    const winBox = $('resultWinners');
    const nextBtn = $('resultNextBtn');

    if (vs.passedOut) {
      if (head) head.textContent = t('passedOutTitle');
      if (sub) sub.textContent = t('passedOutSub') + ' (' + t('carryPotLabel') + ': ' + vs.carriedPotNext + ')';
      if (nextBtn) nextBtn.textContent = t('dealAgainCarry');
    } else {
      if (head) head.textContent = t('handComplete');
      const winners = Array.isArray(vs.winners) ? vs.winners : [];
      const byFold = winners.length === 1 && winners[0].byFold;
      if (sub) sub.textContent = byFold ? t('winByFold') : '';
      if (nextBtn) nextBtn.textContent = t('nextHand');
    }

    if (cryptoEl) {
      if (ui.mode === 'p2p' && ui.p2pCryptoOk !== null) {
        cryptoEl.hidden = false;
        cryptoEl.className = 'result-crypto' + (ui.p2pCryptoOk ? '' : ' fail');
        cryptoEl.textContent = ui.p2pCryptoOk ? ('✓ ' + t('cryptoVerified')) : ('⚠ ' + t('cryptoFailed'));
      } else cryptoEl.hidden = true;
    }

    if (winBox) {
      winBox.replaceChildren();
      for (const w of (vs.winners || [])) {
        const p = vs.players[w.seat];
        const row = document.createElement('div'); row.className = 'win-row';
        const top = document.createElement('div'); top.className = 'win-top';
        const handDesc = w.lowLabel ? w.lowLabel : (w.catKey ? t(w.catKey) : '');
        const left = document.createElement('span');
        left.textContent = (p ? p.name : 'S' + w.seat) + (handDesc ? ' · ' + handDesc : '');
        const amt = document.createElement('strong'); amt.dir = 'ltr'; amt.textContent = '+' + w.amount;
        top.append(left, amt); row.appendChild(top);
        if (Array.isArray(w.cards) && w.cards.length > 0) {
          const cs = document.createElement('div'); cs.className = 'win-cards';
          cs.innerHTML = w.cards.map(c => renderCardHTML(c, { compact: true })).join('');
          row.appendChild(cs);
        }
        winBox.appendChild(row);
      }
    }
  }

  function syncCurtain() {
    const curtain = $('passCurtain');
    if (!curtain) return;
    if (ui.curtainSeat < 0 || !state || state.ended) {
      curtain.hidden = true; return;
    }
    const p = state.players[ui.curtainSeat];
    if (!p) { curtain.hidden = true; return; }
    $('curtainTitle').textContent = t('passTitle');
    $('curtainDesc').textContent = p.name;
    curtain.hidden = false;
  }

  function renderAll() {
    // Always sync #passCurtain BEFORE any early return!
    syncCurtain();
    if (!state) return;

    const viewerSeat = currentViewerSeat();
    const vs = Core.visibleState(state, viewerSeat);

    const modeKey = state.puzzleId ? 'modePuzzle'
      : ui.isSpectator ? 'modeSpectate'
      : ui.mode === 'local' ? 'modeLocal'
      : ui.mode === 'p2p' ? 'modeP2P' : 'modeSolo';
    if ($('modeBadge')) $('modeBadge').textContent = t(modeKey);
    if ($('ruleTag')) $('ruleTag').textContent = Core.ruleShortTag(vs.rules);
    if ($('handTag')) $('handTag').textContent = '#' + vs.handNumber;
    if ($('phaseTag')) $('phaseTag').textContent = phaseLabel(vs.phase);

    const limTag = $('limitTag');
    if (limTag) {
      if (vs.rules.limitType === 'pot' && vs.legal && vs.legal.maxTo > 0) {
        limTag.hidden = false; limTag.textContent = t('limitMaxLabel') + ' ' + vs.legal.maxTo;
      } else limTag.hidden = true;
    }
    const cryptoBadge = $('cryptoBadge');
    if (cryptoBadge) {
      cryptoBadge.hidden = ui.mode !== 'p2p';
      cryptoBadge.textContent = ui.p2pCryptoOk ? ('SRA ✓ ' + ui.roomCode) : ('SRA ' + ui.roomCode);
    }
    const hostAiBadge = $('hostAiBadge');
    if (hostAiBadge) {
      hostAiBadge.hidden = !(ui.mode === 'p2p' && vs.players.some(p => p.isAI));
      hostAiBadge.textContent = t('roomHostAi');
    }

    if ($('potTotal')) $('potTotal').textContent = String(vs.pot);
    const carryPill = $('carryPotPill');
    if (carryPill) {
      if (vs.carriedPot > 0) {
        carryPill.hidden = false;
        carryPill.textContent = t('carryPotLabel') + ': ' + vs.carriedPot;
      } else carryPill.hidden = true;
    }
    const sideWrap = $('sidePotsWrap');
    if (sideWrap) {
      sideWrap.replaceChildren();
      for (const pt of vs.pots) {
        if (pt.name === 'main') continue;
        const sp = document.createElement('span'); sp.className = 'pot-pill side-pot';
        sp.textContent = t('sidePotLabel') + ': ' + pt.amount;
        sideWrap.appendChild(sp);
      }
    }
    const deckRow = $('deckInfoRow');
    if (deckRow) {
      if (vs.reshuffleCount > 0) {
        deckRow.hidden = false;
        deckRow.textContent = t('reshuffledLabel') + ' ×' + vs.reshuffleCount;
      } else deckRow.hidden = true;
    }
    const turnBanner = $('turnBanner');
    if (turnBanner) {
      if (ui.mode === 'p2p' && ui.p2pWaitingLobby) turnBanner.textContent = ui.roomCode + ' · ' + (ui.isHost ? t('p2pWaitingLobby') : t('p2pWaitingHost'));
      else if (state.ended) turnBanner.textContent = vs.passedOut ? t('passedOutTitle') : t('handComplete');
      else if (vs.turn >= 0 && vs.players[vs.turn]) turnBanner.textContent = vs.players[vs.turn].name + ' · ' + phaseLabel(vs.phase);
      else turnBanner.textContent = '';
    }

    const pzBanner = $('puzzleBanner');
    if (pzBanner) {
      if (state.puzzleId) {
        const pz = Core.PUZZLES.find(x => x.id === state.puzzleId);
        if (pz) {
          pzBanner.hidden = false;
          $('puzzleTitle').textContent = t(pz.titleKey);
          $('puzzleDesc').textContent = t(pz.descKey);
        } else pzBanner.hidden = true;
      } else pzBanner.hidden = true;
    }

    // Eval MUST run before renderHero so optimal keep/drop borders show immediately!
    renderEval(vs, viewerSeat);
    renderActionButtons(vs, viewerSeat);
    renderSeats(vs, viewerSeat);
    renderHero(vs, viewerSeat);
    renderTrackerMatrix(vs, viewerSeat);
    renderLog(vs);
    renderScoreboard(vs);
    renderResult(vs);
  }

  function recordHandScoresIfEnded() {
    if (!state || !state.ended || state.puzzleId) return;
    if (state.passedOut) {
      ui.carriedPot = state.carriedPotNext || 0;
    } else {
      ui.carriedPot = 0;
    }
    const bucket = ui.mode === 'solo' ? ui.soloScores : ui.multiScores;
    for (const p of state.players) {
      const delta = Core.cleanZero(p.stack - p.startStack);
      const cur = bucket[p.name] || { net: 0, hands: 0, wins: 0 };
      cur.net = Core.cleanZero(cur.net + delta);
      cur.hands += 1;
      if ((state.winners || []).some(w => w.seat === p.seat)) cur.wins += 1;
      bucket[p.name] = cur;
    }
    seatTemplates = state.players.map(p => ({
      seat: p.seat, name: p.name, isAI: p.isAI, aiLevel: p.aiLevel,
      stack: p.stack, buyIn: p.buyIn, handsWon: p.handsWon, handsPlayed: p.handsPlayed,
      vpipCount: p.vpipCount, pfrCount: p.pfrCount, rebuys: p.rebuys
    }));
    persistPrefs();
  }

  function handleTurnTransitions() {
    clearAiTimer();
    ui.selectedDiscards.clear();
    if (!state) return;
    if (state.ended) {
      recordHandScoresIfEnded();
      ui.curtainSeat = -1;
      renderAll();
      if (ui.mode === 'p2p' && ui.isHost && ui.transport) broadcastP2PState();
      return;
    }

    const activeSeat = state.turn;
    const p = state.players[activeSeat];
    if (!p) return;

    if (ui.mode === 'p2p' && ui.isHost && ui.transport) broadcastP2PState();

    if (p.isAI && (ui.mode !== 'p2p' || ui.isHost)) {
      const expectedHand = state.handNumber;
      const expectedEpoch = state.controllerEpoch || 0;
      const expectedSeq = state.seq || 0;
      renderAll();
      ui.aiTimer = setTimeout(() => {
        if (!state || state.ended || state.turn !== activeSeat ||
            state.handNumber !== expectedHand ||
            (state.controllerEpoch || 0) !== expectedEpoch ||
            (state.seq || 0) !== expectedSeq) return;
        const vs = Core.visibleState(state, activeSeat);
        const move = AI.chooseAction(vs, activeSeat, p.aiLevel || ui.aiLevel);
        const meta = { controllerEpoch: expectedEpoch, seq: expectedSeq };
        try {
          if (state.phase === 'draw') {
            state = Core.applyDraw(state, activeSeat, move.discardIndices || [], meta);
          } else {
            state = Core.applyAction(state, activeSeat, move.action, move.amount, meta);
          }
        } catch {
          if (state.phase === 'draw') state = Core.applyDraw(state, activeSeat, [], meta);
          else {
            const leg = Core.legalActions(state, activeSeat);
            state = Core.applyAction(state, activeSeat, leg.canCheck ? 'check' : 'fold', undefined, meta);
          }
        }
        handleTurnTransitions();
      }, 260);
      return;
    }

    if (ui.mode === 'local' && !p.isAI) {
      const humans = state.players.filter(pl => !pl.isAI).length;
      if (humans >= 2 && ui.activeViewerSeat !== activeSeat) {
        ui.curtainSeat = activeSeat;
        ui.activeViewerSeat = activeSeat;
      }
    }
    renderAll();
  }

  function pushUndoSnapshot() {
    if (!state) return;
    ui.undoStack.push(Core.cloneState(state));
    if (ui.undoStack.length > 60) ui.undoStack.shift();
    ui.redoStack = [];
  }

  function doHumanAction(action, amount) {
    if (!state || state.ended || ui.curtainSeat >= 0 || ui.isSpectator) return;
    const viewerSeat = currentViewerSeat();
    if (viewerSeat !== state.turn) return;

    if (ui.mode === 'p2p' && !ui.isHost && ui.transport) {
      if (ui.pendingActionReq) return;
      const reqId = ui.transport.peerId + ':' + (++ui.p2pActionSeq) + ':' + Date.now().toString(36);
      ui.pendingActionReq = reqId;
      ui.pendingActionTimer = setTimeout(() => clearPendingAction(), 3000);
      ui.transport.sendTo(ui.transport.hostPeerId, {
        type: 'fcd_action',
        seat: viewerSeat,
        action,
        amount,
        reqId,
        handNumber: state.handNumber,
        seq: state.seq,
        controllerEpoch: state.controllerEpoch
      });
      return;
    }

    pushUndoSnapshot();
    const meta = { controllerEpoch: state.controllerEpoch || 0 };
    try {
      if (state.phase === 'draw') {
        state = Core.applyDraw(state, viewerSeat, Array.isArray(amount) ? amount : [], meta);
      } else {
        state = Core.applyAction(state, viewerSeat, action, amount, meta);
      }
      ui.resultDismissed = false;
      handleTurnTransitions();
    } catch (err) {
      ui.undoStack.pop();
      showToast(err && err.message ? err.message : 'Illegal action');
    }
  }

  function executeUndo() {
    clearAiTimer();
    if (!ui.undoStack.length) return;
    const nextSeq = (state && Number.isInteger(state.seq) ? state.seq : 0) + 1;
    const nextEpoch = (state && Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0) + 1;
    ui.redoStack.push(Core.cloneState(state));
    state = ui.undoStack.pop();
    state.seq = nextSeq;
    state.controllerEpoch = nextEpoch;
    ui.selectedDiscards.clear();
    ui.resultDismissed = false;
    ui.curtainSeat = -1;
    if (ui.mode === 'local') ui.activeViewerSeat = state.turn;
    renderAll();
  }

  function requestUndo() {
    if (ui.isSpectator || ui.p2pWaitingLobby) return;
    if (ui.mode === 'p2p') {
      const canP2P = ui.isHost ? ui.undoStack.length > 0 : ui.p2pCanUndo;
      if (!canP2P || !ui.transport) return;
      if (ui.isHost && ui.p2pSeats.size === 0) {
        executeUndo();
        broadcastP2PState();
        return;
      }
      ui.transport.broadcast({ type: 'fcd_undo_req', fromSeat: currentViewerSeat() }, 'player');
      showToast(t('undoRequestTitle') + '…');
      return;
    }
    if (!ui.undoStack.length) return;
    const humans = state.players.filter(p => !p.isAI).length;
    if (ui.mode === 'solo' || humans <= 1 || state.puzzleId) {
      executeUndo();
      return;
    }
    ui.pendingUndoFromSeat = currentViewerSeat();
    $('undoReqDesc').textContent = state.players[ui.pendingUndoFromSeat]?.name || '';
    $('undoReqDialog').showModal();
  }

  function executeForward() {
    clearAiTimer();
    if (!ui.redoStack.length || ui.isSpectator) return;
    const nextSeq = (state && Number.isInteger(state.seq) ? state.seq : 0) + 1;
    const nextEpoch = (state && Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0) + 1;
    ui.undoStack.push(Core.cloneState(state));
    state = ui.redoStack.pop();
    state.seq = nextSeq;
    state.controllerEpoch = nextEpoch;
    ui.selectedDiscards.clear();
    ui.resultDismissed = false;
    if (ui.mode === 'local') ui.activeViewerSeat = state.turn;
    renderAll();
  }

  function startNewHand(opts) {
    cleanup();
    const o = opts || {};
    ui.undoStack = [];
    ui.redoStack = [];
    ui.selectedDiscards.clear();
    ui.resultDismissed = false;
    ui.p2pCryptoOk = null;
    if (o.rules) rules = Core.normalizeRules(o.rules);
    if (o.freshSeats) {
      seatTemplates = Core.createSessionSeats(rules, o.seats || null);
      ui.carriedPot = 0;
    } else {
      seatTemplates = Core.createSessionSeats(rules, seatTemplates);
    }
    if (ui.mode === 'solo') {
      seatTemplates.forEach((s, idx) => { s.isAI = idx !== 0; if (s.isAI) s.aiLevel = ui.aiLevel; });
    }
    const carry = o.carriedPot != null ? o.carriedPot : (rules.gameMode === 'jacks_or_better' ? ui.carriedPot : 0);

    state = Core.startHand({
      rules,
      handNumber: handCounter++,
      carriedPot: carry,
      seats: seatTemplates,
      deck: o.deck || undefined,
      cryptoProofOk: o.cryptoProofOk
    });

    if (ui.mode === 'local') {
      const firstHuman = state.players.findIndex(p => !p.isAI);
      ui.activeViewerSeat = firstHuman >= 0 ? firstHuman : 0;
      const humans = state.players.filter(p => !p.isAI).length;
      if (humans >= 2 && !state.players[state.turn].isAI) {
        ui.activeViewerSeat = state.turn;
        ui.curtainSeat = state.turn;
      } else ui.curtainSeat = -1;
    } else {
      ui.activeViewerSeat = 0;
      ui.curtainSeat = -1;
    }
    handleTurnTransitions();
  }

  function loadPuzzle(puzzleId) {
    cleanup();
    try {
      state = Core.loadPuzzleState(puzzleId);
      rules = Core.normalizeRules(state.rules);
      ui.mode = 'solo';
      ui.undoStack = [];
      ui.redoStack = [];
      ui.selectedDiscards.clear();
      ui.resultDismissed = false;
      ui.curtainSeat = -1;
      ui.activeViewerSeat = 0;
      ui.isSpectator = false;
      renderAll();
    } catch (err) {
      showToast(err && err.message ? err.message : 'Puzzle error');
    }
  }

  // ---- Mental Poker SRA 52/53 P2P Protocol (Host-coordinated deal + post-hand proof verification) ----
  function updateP2PLobbyInfo(statusText) {
    const info = $('p2pRoomInfo'), leaveRow = $('p2pLeaveRow'), startBtn = $('p2pStartDealBtn');
    const humanCount = 1 + ui.p2pSeats.size;
    if (info) {
      info.hidden = false;
      info.textContent = ui.roomCode + ' · ' + (statusText || (ui.p2pWaitingLobby ? t('p2pWaitingLobby') : 'live')) +
        (ui.isHost ? (' · ' + t('p2pJoinedCount').replace('{n}', String(humanCount))) : '');
    }
    if (leaveRow) leaveRow.hidden = false;
    if (startBtn) startBtn.hidden = !(ui.isHost && ui.p2pWaitingLobby);
  }

  function startP2PRound() {
    if (!ui.isHost || !ui.transport) return;
    cleanup();
    ui.p2pWaitingLobby = false;
    const deckSize = Core.deckSizeOf(rules);
    const playerIds = seatTemplates.map((s, i) => 'seat' + i);
    const proto = MP.runFullProtocol(playerIds, { deckSize, handSize: 5 });
    ui.mpSession = proto;
    const hands = proto.dealHands();
    const mapId = idx => (idx === 52 && rules.jokerBug) ? Core.JOKER_RED : idx;
    const presetHands = playerIds.map(pid => hands[pid].map(mapId));
    const stockDeck = [];
    while (true) {
      const drawn = proto.drawNextPrivateCard(playerIds[0]);
      if (!drawn) break;
      stockDeck.push(mapId(drawn.card));
    }
    const proof = proto.buildProofBundle();
    const verified = MP.verifyProofBundle(proof);
    ui.p2pCryptoOk = verified.ok;

    state = Core.startHand({
      rules,
      handNumber: handCounter++,
      carriedPot: rules.gameMode === 'jacks_or_better' ? ui.carriedPot : 0,
      seats: seatTemplates,
      presetHands,
      deck: stockDeck,
      cryptoProofOk: verified.ok
    });
    // Explicitly stamp cryptoProofOk AFTER startHand
    state.cryptoProofOk = verified.ok;
    ui.undoStack = [];
    ui.redoStack = [];
    ui.selectedDiscards.clear();
    ui.resultDismissed = false;
    updateP2PLobbyInfo('live');
    broadcastP2PState();
    handleTurnTransitions();
  }

  function broadcastP2PState() {
    if (!ui.transport || !state) return;
    const canUndo = ui.undoStack.length > 0;
    const waitingLobby = Boolean(ui.p2pWaitingLobby);
    for (const [peerId, entry] of ui.transport.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator' || !ui.p2pSeats.has(peerId)) {
        ui.transport.sendTo(peerId, { type: 'fcd_state', state: Core.visibleState(state, -1), cryptoOk: ui.p2pCryptoOk, canUndo: false, waitingLobby });
      } else {
        const seat = ui.p2pSeats.get(peerId);
        ui.transport.sendTo(peerId, { type: 'fcd_state', state: Core.visibleState(state, seat), assignedSeat: seat, cryptoOk: ui.p2pCryptoOk, canUndo, waitingLobby });
      }
    }
  }

  function connectP2P(opts) {
    if (!P2P) { showToast('Offline copy — Online P2P unavailable'); return; }
    cleanup({ p2p: true });
    const room = P2P.normalizeRoomCode(opts.roomCode) || P2P.genRoomCode();
    const mode = opts.transportMode || $('p2pTransportSelect')?.value || 'webrtc';
    ui.mode = 'p2p';
    ui.roomCode = room;
    ui.isHost = Boolean(opts.isHost);
    ui.isSpectator = opts.role === 'spectator';
    ui.p2pRoleSeat = ui.isHost ? 0 : (ui.isSpectator ? -1 : 1);
    ui.p2pWaitingLobby = true;
    ui.undoStack = [];
    ui.redoStack = [];

    ui.transport = new P2P.PeerTransport({
      mode, roomCode: room, isHost: ui.isHost, role: opts.role || 'player',
      onStatus: (status, detail) => {
        updateP2PLobbyInfo(status + (detail && detail !== room ? ' (' + detail + ')' : ''));
        if (status === 'ready' && ui.isHost) {
          updateP2PLobbyInfo(t('p2pWaitingLobby'));
          renderAll();
        }
        if (status === 'rejected') showToast('Room full: ' + detail);
      },
      onPeerJoin: (peerId, role) => {
        if (!ui.isHost) return;
        if (role !== 'spectator') {
          const taken = new Set(ui.p2pSeats.values());
          const openSeat = seatTemplates.findIndex((s, i) => i > 0 && !taken.has(i));
          if (openSeat >= 0) {
            ui.p2pSeats.set(peerId, openSeat);
            seatTemplates[openSeat].isAI = false;
            if (state && state.players[openSeat]) {
              state.players[openSeat].isAI = false;
              state.controllerEpoch = (state.controllerEpoch || 0) + 1;
              clearAiTimer();
            }
          }
        }
        updateP2PLobbyInfo();
        broadcastP2PState();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        const seat = ui.p2pSeats.get(peerId);
        if (seat !== undefined) {
          ui.p2pSeats.delete(peerId);
          if (seatTemplates[seat]) seatTemplates[seat].isAI = true;
          if (state && state.players[seat]) {
            state.players[seat].isAI = true;
            state.controllerEpoch = (state.controllerEpoch || 0) + 1;
            clearAiTimer();
          }
          showToast('Seat ' + (seat + 1) + ' (' + reason + ') → AI');
          updateP2PLobbyInfo();
          if (!ui.p2pWaitingLobby && state) handleTurnTransitions();
          else { broadcastP2PState(); renderAll(); }
        }
      },
      onMessage: (msg, fromPeer) => {
        if (ui.isHost) {
          if (msg.type === 'fcd_action' && !ui.p2pWaitingLobby) {
            const seat = ui.p2pSeats.get(fromPeer);
            if (state && !state.ended && Number.isInteger(seat) && seat === state.turn &&
                (msg.handNumber == null || msg.handNumber === state.handNumber)) {
              const prev = state;
              pushUndoSnapshot();
              const meta = { reqId: msg.reqId, seq: msg.seq, controllerEpoch: msg.controllerEpoch };
              try {
                const next = state.phase === 'draw'
                  ? Core.applyDraw(state, seat, Array.isArray(msg.amount) ? msg.amount : [], meta)
                  : Core.applyAction(state, seat, msg.action, msg.amount, meta);
                if (next === prev) {
                  ui.undoStack.pop();
                } else {
                  state = next;
                  handleTurnTransitions();
                }
              } catch {
                ui.undoStack.pop();
              }
            }
          } else if (msg.type === 'fcd_undo_req') {
            const reqSeat = ui.p2pSeats.get(fromPeer);
            if (!ui.undoStack.length || !Number.isInteger(reqSeat)) return;
            ui.pendingUndoFromSeat = reqSeat;
            ui.pendingUndoPeer = fromPeer;
            $('undoReqDesc').textContent = state.players[ui.pendingUndoFromSeat]?.name || '';
            $('undoReqDialog').showModal();
          } else if (msg.type === 'fcd_undo_res') {
            if (msg.accepted) {
              executeUndo();
              broadcastP2PState();
              showToast(t('p2pUndoAccepted'));
            } else {
              showToast(t('p2pUndoDeclined'));
            }
          }
        } else {
          if (msg.type === 'fcd_state' && msg.state) {
            const msgHand = Number.isInteger(msg.state.handNumber) ? msg.state.handNumber : 0;
            const msgSeq = Number.isInteger(msg.state.seq) ? msg.state.seq : 0;
            if (msgHand < ui.p2pSyncedHand || (msgHand === ui.p2pSyncedHand && msgSeq < ui.p2pSyncedSeq)) return;
            ui.p2pSyncedHand = msgHand;
            ui.p2pSyncedSeq = msgSeq;
            clearPendingAction();
            if (Number.isInteger(msg.assignedSeat) && !ui.isSpectator) ui.p2pRoleSeat = msg.assignedSeat;
            if (msg.cryptoOk != null) ui.p2pCryptoOk = msg.cryptoOk;
            ui.p2pCanUndo = Boolean(msg.canUndo);
            ui.p2pWaitingLobby = Boolean(msg.waitingLobby);
            state = msg.state;
            rules = Core.normalizeRules(state.rules);
            renderAll();
          } else if (msg.type === 'fcd_undo_req') {
            ui.pendingUndoFromSeat = msg.fromSeat;
            ui.pendingUndoPeer = fromPeer;
            $('undoReqDesc').textContent = (state && state.players[msg.fromSeat] ? state.players[msg.fromSeat].name : ('Seat ' + (msg.fromSeat + 1)));
            $('undoReqDialog').showModal();
          } else if (msg.type === 'fcd_undo_res') {
            showToast(msg.accepted ? t('p2pUndoAccepted') : t('p2pUndoDeclined'));
          }
        }
      }
    });
    ui.transport.start();
    renderAll();
  }

  function disconnectP2P(handoverToAi) {
    cleanup({ p2p: true, handoverToAi, resetSeatsToAi: true });
    ui.mode = 'solo';
    startNewHand({ freshSeats: true });
  }

  // ---- Mode Dialog Seat Config ----
  function renderSeatConfigDraft() {
    const box = $('seatConfigBox');
    if (!box) return;
    box.replaceChildren();
    const count = Math.max(2, Math.min(6, Number($('rPlayerCount').value) || 5));
    while (ui.modalSeatsDraft.length < count) {
      const idx = ui.modalSeatsDraft.length;
      ui.modalSeatsDraft.push({ seat: idx, name: idx === 0 ? 'You' : 'AI ' + idx, isAI: ui.modalModeDraft === 'local' ? false : idx !== 0, aiLevel: ui.aiLevel });
    }
    ui.modalSeatsDraft = ui.modalSeatsDraft.slice(0, count);
    ui.modalSeatsDraft.forEach((s, i) => {
      const row = document.createElement('div'); row.className = 'seat-cfg-row';
      const lbl = document.createElement('span'); lbl.textContent = '#' + (i + 1);
      const sel = document.createElement('select');
      const optH = document.createElement('option'); optH.value = 'human'; optH.textContent = t('seatHuman'); sel.appendChild(optH);
      for (let l = 1; l <= 6; l++) {
        const o = document.createElement('option'); o.value = 'ai:' + l; o.textContent = t('seatAiLv') + l; sel.appendChild(o);
      }
      sel.value = s.isAI ? ('ai:' + (s.aiLevel || 4)) : 'human';
      sel.onchange = () => {
        if (sel.value === 'human') { s.isAI = false; s.name = i === 0 ? 'You' : 'Player ' + (i + 1); }
        else { s.isAI = true; s.aiLevel = Number(sel.value.split(':')[1]) || 4; s.name = 'AI ' + i; }
      };
      row.append(lbl, sel); box.appendChild(row);
    });
  }

  function populateModeDialog() {
    ui.modalModeDraft = ui.mode;
    ui.modalPresetDraft = rules.preset;
    ui.modalSeatsDraft = seatTemplates.map(s => ({ seat: s.seat, name: s.name, isAI: s.isAI, aiLevel: s.aiLevel }));
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b.dataset.mode === ui.modalModeDraft);
    $('p2pLobbyBox').hidden = ui.modalModeDraft !== 'p2p';
    $('rPlayerCount').value = String(rules.playerCount);
    $('assistPolicySelect').value = ui.assistPolicy;
    syncRuleInputs(rules);
    renderSeatConfigDraft();
  }

  function syncRuleInputs(r) {
    for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) b.classList.toggle('active', b.dataset.preset === r.preset);
    $('rGameMode').value = r.gameMode;
    $('rLimitType').value = r.limitType;
    $('rMaxDrawMode').value = r.maxDrawMode;
    $('rBuyInBB').value = String(r.buyInBB);
    $('rAnteEnabled').checked = Boolean(r.anteEnabled);
    $('rAnteEnabled').disabled = r.gameMode === 'jacks_or_better';
    $('rJokerBug').checked = Boolean(r.jokerBug);
  }

  function openShareDialog() {
    const base = location.origin === 'null' ? 'https://peterkuo.github.io/five-card-draw/' : (location.origin + location.pathname);
    let urlStr = base + '?lang=' + encodeURIComponent(ui.lang);
    if (ui.mode === 'p2p' && ui.roomCode) urlStr += '&room=' + encodeURIComponent(ui.roomCode);
    else if (state && state.puzzleId) urlStr += '#puzzle=' + encodeURIComponent(state.puzzleId) + '&rules=' + encodeURIComponent(Core.encodeRulesParam(rules));
    else urlStr += '#rules=' + encodeURIComponent(Core.encodeRulesParam(rules));

    $('shareUrlInput').value = urlStr;
    $('shareDesc').textContent = (ui.mode === 'p2p' && ui.roomCode)
      ? ('Room ' + ui.roomCode + ' · ' + Core.ruleShortTag(rules))
      : (t('appTitle') + ' · ' + Core.ruleShortTag(rules));
    const qrBox = $('shareQrBox'); qrBox.replaceChildren();
    try { qrBox.innerHTML = Qr(urlStr, 'M').toSvg({ pixelSize: 180, margin: 2 }); } catch { qrBox.textContent = urlStr; }
    const nativeBtn = $('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = !(navigator.share && typeof navigator.share === 'function');
    $('shareDialog').showModal();
  }

  function openPuzzleDialog() {
    const list = $('puzzleList');
    if (!list) return;
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const row = document.createElement('div'); row.className = 'puzzle-item';
      const info = document.createElement('div'); info.className = 'puzzle-item-info';
      const st = document.createElement('strong'); st.textContent = t(pz.titleKey);
      const sp = document.createElement('span'); sp.textContent = t(pz.descKey);
      info.append(st, sp);
      const btns = document.createElement('div'); btns.className = 'puzzle-item-btns';
      const play = document.createElement('button'); play.type = 'button'; play.className = 'mini-btn'; play.textContent = t('applyStart');
      play.onclick = () => { $('puzzleDialog').close(); loadPuzzle(pz.id); };
      btns.appendChild(play); row.append(info, btns); list.appendChild(row);
    }
    $('puzzleDialog').showModal();
  }

  function switchSideTab(target) {
    ui.sideTab = target;
    const side = $('paneSide');
    if (side) side.dataset.sideTab = target;
    for (const b of document.querySelectorAll('.side-tab-btn')) {
      const active = b.dataset.sideTarget === target;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    }
  }

  function switchMobileTab(target) {
    ui.mobileTab = target;
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = target;
    for (const b of document.querySelectorAll('.tab-btn')) b.classList.toggle('active', b.dataset.tabTarget === target);
  }

  function bindEvents() {
    $('language').onchange = e => { ui.langPref = e.target.value; persistPrefs(); applyLanguage(resolveInitialLang()); };
    $('levelSelect').onchange = e => {
      ui.aiLevel = Math.max(1, Math.min(6, Number(e.target.value) || 4));
      if (state && ui.mode === 'solo') state.players.forEach(p => { if (p.isAI) p.aiLevel = ui.aiLevel; });
      persistPrefs(); renderAll();
    };
    $('shareBtn').onclick = openShareDialog;
    $('resultShareBtn').onclick = openShareDialog;
    $('help').onclick = () => $('helpDialog').showModal();

    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.onclick = () => { const d = $(btn.dataset.close); if (d && d.open) d.close(); };
    }

    // Draw controls
    $('clearDiscardBtn').onclick = () => { ui.selectedDiscards.clear(); renderAll(); };
    $('drawSubmitBtn').onclick = () => {
      const dropList = [...ui.selectedDiscards].sort((a, b) => a - b);
      doHumanAction(dropList.length === 0 ? 'pat' : 'draw', dropList);
    };

    // Bet controls
    const setDraftBet = val => {
      if (!state || state.ended) return;
      const leg = Core.legalActions(state, currentViewerSeat());
      if (!leg.canBet && !leg.canRaise) return;
      ui.draftBet = Math.max(leg.minTo, Math.min(leg.maxTo, Math.round(Number(val) || leg.minTo)));
      renderActionButtons(Core.visibleState(state, currentViewerSeat()), currentViewerSeat());
    };
    $('betSlider').oninput = e => setDraftBet(e.target.value);
    $('betInput').onchange = e => setDraftBet(e.target.value);
    $('betThirdBtn').onclick = () => setDraftBet(Core.legalActions(state, currentViewerSeat()).thirdPotTo);
    $('betHalfBtn').onclick = () => setDraftBet(Core.legalActions(state, currentViewerSeat()).halfPotTo);
    $('betPotBtn').onclick = () => setDraftBet(Core.legalActions(state, currentViewerSeat()).potRaiseTo);
    $('betAllInBtn').onclick = () => {
      if ($('betAllInBtn').disabled) return;
      const leg = Core.legalActions(state, currentViewerSeat());
      setDraftBet(Math.min(leg.allInTo, leg.maxTo));
    };

    $('foldBtn').onclick = () => doHumanAction('fold');
    $('callCheckBtn').onclick = () => {
      const leg = Core.legalActions(state, currentViewerSeat());
      doHumanAction(leg.canCheck ? 'check' : 'call', leg.callAmt);
    };
    $('raiseBetBtn').onclick = () => {
      const leg = Core.legalActions(state, currentViewerSeat());
      if (leg.canBet) doHumanAction('bet', ui.draftBet);
      else if (leg.canRaise) doHumanAction('raise', ui.draftBet);
    };

    // Toolbar & mobile quick bar
    const toggleEval = () => {
      ui.evalOn = !ui.evalOn;
      if (ui.evalOn) {
        switchSideTab('eval');
        if (window.innerWidth <= 959) switchMobileTab('eval');
      }
      renderAll();
    };
    $('evalToggleBtn').onclick = toggleEval;
    $('evalStatusTag').onclick = toggleEval;
    $('mEvalBtn').onclick = toggleEval;
    $('undoBtn').onclick = requestUndo;
    $('mUndoBtn').onclick = requestUndo;
    $('redoBtn').onclick = executeForward;
    $('newHandBtn').onclick = () => (ui.mode === 'p2p' && ui.isHost ? startP2PRound() : startNewHand());
    $('mNewBtn').onclick = () => (ui.mode === 'p2p' && ui.isHost ? startP2PRound() : startNewHand());
    $('resultNextBtn').onclick = () => (ui.mode === 'p2p' && ui.isHost ? startP2PRound() : startNewHand());
    $('resultReplayBtn').onclick = () => { ui.resultDismissed = true; renderAll(); };
    $('resultCloseBtn').onclick = () => { ui.resultDismissed = true; renderAll(); };
    $('showResultBtn').onclick = () => { ui.resultDismissed = false; renderAll(); };
    $('rebuyBtn').onclick = () => {
      if (!state) return;
      const startChips = rules.buyInBB * rules.bb;
      const seatIdx = currentViewerSeat();
      const target = seatTemplates[seatIdx >= 0 ? seatIdx : 0];
      if (target) { target.stack = startChips; target.buyIn += startChips; target.rebuys = (target.rebuys || 0) + 1; }
      startNewHand();
    };
    $('puzzleHintBtn').onclick = () => {
      const pz = state && Core.PUZZLES.find(x => x.id === state.puzzleId);
      if (pz) showToast(t(pz.hintKey));
    };

    const openMode = () => { populateModeDialog(); $('modeDialog').showModal(); };
    $('modeBtn').onclick = openMode;
    $('mModeBtn').onclick = openMode;

    // Switching Solo -> Pass & Play auto-fills human seats!
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.onclick = () => {
        const m = b.dataset.mode;
        ui.modalModeDraft = m;
        for (const x of document.querySelectorAll('#modeSegRow .seg-btn')) x.classList.toggle('active', x === b);
        $('p2pLobbyBox').hidden = m !== 'p2p';
        if (m === 'local') {
          if (ui.modalSeatsDraft.filter(s => !s.isAI).length < 2) {
            ui.modalSeatsDraft.forEach((s, i) => { s.isAI = false; s.name = 'Player ' + (i + 1); });
          }
        } else if (m === 'solo') {
          ui.modalSeatsDraft.forEach((s, i) => { s.isAI = i !== 0; s.name = i === 0 ? 'You' : 'AI ' + i; });
        }
        renderSeatConfigDraft();
      };
    }

    $('rPlayerCount').onchange = renderSeatConfigDraft;
    $('rGameMode').onchange = () => {
      const gm = $('rGameMode').value;
      $('rAnteEnabled').disabled = gm === 'jacks_or_better';
      if (gm === 'jacks_or_better') $('rAnteEnabled').checked = true;
    };
    for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) {
      b.onclick = () => {
        const pr = Core.RULE_PRESETS[b.dataset.preset];
        if (!pr) return;
        ui.modalPresetDraft = b.dataset.preset;
        syncRuleInputs(pr);
      };
    }

    $('applyModeBtn').onclick = () => {
      if (ui.modalModeDraft === 'p2p' && !ui.transport) {
        showToast(t('p2pCreateOrJoinFirst'));
        return;
      }
      if (ui.modalModeDraft !== 'p2p' && ui.transport) {
        cleanup({ p2p: true, resetSeatsToAi: ui.modalModeDraft === 'solo' });
      }
      ui.mode = ui.modalModeDraft;
      ui.assistPolicy = $('assistPolicySelect').value;
      const gameMode = $('rGameMode').value;
      rules = Core.normalizeRules({
        gameMode,
        limitType: $('rLimitType').value,
        playerCount: Number($('rPlayerCount').value) || 5,
        maxDrawMode: $('rMaxDrawMode').value,
        buyInBB: Number($('rBuyInBB').value) || 100,
        anteEnabled: gameMode === 'jacks_or_better' ? true : $('rAnteEnabled').checked,
        jokerBug: $('rJokerBug').checked,
        sb: 10, bb: 20, anteAmt: 10
      });
      if (ui.mode === 'local' && ui.modalSeatsDraft.filter(s => !s.isAI).length < 2) {
        ui.modalSeatsDraft.forEach((s, i) => { s.isAI = false; s.name = 'Player ' + (i + 1); });
      }
      const startChips = rules.buyInBB * rules.bb;
      seatTemplates = ui.modalSeatsDraft.slice(0, rules.playerCount).map((s, i) => ({
        seat: i, name: s.name || (i === 0 ? 'You' : 'AI ' + i), isAI: Boolean(s.isAI), aiLevel: s.aiLevel || ui.aiLevel,
        stack: startChips, buyIn: startChips, handsWon: 0, handsPlayed: 0, vpipCount: 0, pfrCount: 0, rebuys: 0
      }));
      persistPrefs();
      $('modeDialog').close();
      if (ui.mode === 'p2p') {
        if (ui.isHost) startP2PRound();
        else renderAll();
      } else {
        startNewHand({ rules, freshSeats: true, seats: seatTemplates });
      }
    };

    $('createRoomBtn').onclick = () => { if (!P2P) showToast('Offline copy — Online P2P unavailable'); else connectP2P({ isHost: true, role: 'player' }); };
    $('p2pStartDealBtn').onclick = () => {
      if (!ui.isHost || !ui.transport) return;
      if ($('modeDialog').open) $('modeDialog').close();
      startP2PRound();
    };
    $('joinRoomBtn').onclick = () => {
      if (!P2P) { showToast('Offline copy — Online P2P unavailable'); return; }
      const code = P2P.normalizeRoomCode($('joinRoomInput').value);
      if (code.length !== 4) { showToast(t('enterRoomCode')); return; }
      connectP2P({ isHost: false, roomCode: code, role: 'player' });
    };
    $('spectateBtn').onclick = () => {
      if (!P2P) { showToast('Offline copy — Online P2P unavailable'); return; }
      const code = P2P.normalizeRoomCode($('joinRoomInput').value);
      if (code.length !== 4) { showToast(t('enterRoomCode')); return; }
      connectP2P({ isHost: false, roomCode: code, role: 'spectator' });
    };
    $('leaveToAiBtn').onclick = () => disconnectP2P(true);
    $('disconnectBtn').onclick = () => disconnectP2P(false);

    const onFeltChange = val => { ui.felt = val; applyAppearance(); persistPrefs(); };
    const onFourColorChange = val => { ui.fourColor = val; applyAppearance(); persistPrefs(); renderAll(); };
    if ($('feltSelect')) $('feltSelect').onchange = e => onFeltChange(e.target.value);
    if ($('helpFeltSelect')) $('helpFeltSelect').onchange = e => onFeltChange(e.target.value);
    if ($('fourColorToggle')) $('fourColorToggle').onchange = e => onFourColorChange(e.target.checked);
    if ($('helpFourColor')) $('helpFourColor').onchange = e => onFourColorChange(e.target.checked);
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => { ui.shellTheme = btn.dataset.swatch; persistPrefs(); applyShellTheme(); };
    });
    if ($('helpShellColor')) {
      $('helpShellColor').oninput = e => { ui.shellTheme = 'custom'; ui.shellCustomColor = e.target.value; persistPrefs(); applyShellTheme(); };
    }
    initSidebarResizer();

    $('curtainRevealBtn').onclick = () => { ui.curtainSeat = -1; renderAll(); };
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (ui.mode === 'p2p' && ui.transport) {
        if (ui.isHost) {
          executeUndo();
          broadcastP2PState();
          ui.transport.broadcast({ type: 'fcd_undo_res', accepted: true }, 'player');
        } else {
          ui.transport.sendTo(ui.transport.hostPeerId, { type: 'fcd_undo_res', accepted: true });
        }
        ui.pendingUndoPeer = null;
        return;
      }
      executeUndo();
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      if (ui.mode === 'p2p' && ui.transport) {
        if (ui.isHost && ui.pendingUndoPeer) {
          ui.transport.sendTo(ui.pendingUndoPeer, { type: 'fcd_undo_res', accepted: false });
        } else if (!ui.isHost) {
          ui.transport.sendTo(ui.transport.hostPeerId, { type: 'fcd_undo_res', accepted: false });
        }
        ui.pendingUndoPeer = null;
      }
      showToast(t('decline'));
    };

    $('resetScoreBtn').onclick = () => {
      const btn = $('resetScoreBtn');
      if (!btn.classList.contains('confirming')) {
        btn.classList.add('confirming');
        btn.textContent = t('confirmReset');
        if (ui.resetConfirmTimer) clearTimeout(ui.resetConfirmTimer);
        ui.resetConfirmTimer = setTimeout(() => {
          btn.classList.remove('confirming');
          btn.textContent = t('resetScores');
          ui.resetConfirmTimer = null;
        }, 3000);
        return;
      }
      if (ui.resetConfirmTimer) { clearTimeout(ui.resetConfirmTimer); ui.resetConfirmTimer = null; }
      btn.classList.remove('confirming');
      btn.textContent = t('resetScores');
      if (ui.mode === 'solo') ui.soloScores = {};
      else ui.multiScores = {};
      persistPrefs();
      renderScoreboard(Core.visibleState(state, currentViewerSeat()));
      showToast(t('resetScores'));
    };

    for (const b of document.querySelectorAll('.side-tab-btn')) b.onclick = () => switchSideTab(b.dataset.sideTarget);
    for (const b of document.querySelectorAll('.tab-btn')) b.onclick = () => switchMobileTab(b.dataset.tabTarget);

    $('ioBtn').onclick = () => { $('ioTextarea').value = state ? Core.exportRecord(state) : ''; $('ioStatus').textContent = ''; $('ioDialog').showModal(); };
    $('ioCopyBtn').onclick = async () => { showToast((await safeCopyText($('ioTextarea').value)) ? t('copied') : t('copyFailed')); };
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = 'five-card-draw-hand-' + (state ? state.handNumber : 1) + '.txt';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    };
    $('ioImportBtn').onclick = () => {
      try {
        const restored = Core.importRecord($('ioTextarea').value);
        state = restored;
        rules = Core.normalizeRules(restored.rules);
        seatTemplates = restored.players.map(p => ({ seat: p.seat, name: p.name, isAI: p.isAI, aiLevel: p.aiLevel, stack: p.stack, buyIn: p.buyIn }));
        ui.undoStack = []; ui.redoStack = []; ui.selectedDiscards.clear(); ui.resultDismissed = false;
        $('ioDialog').close(); showToast(t('recordLoaded')); renderAll();
      } catch (err) {
        $('ioStatus').textContent = t('recordInvalid') + ': ' + (err && err.message ? err.message : '');
      }
    };

    $('puzzleBtn').onclick = openPuzzleDialog;
    $('shareCopyLinkBtn').onclick = async () => { showToast((await safeCopyText($('shareUrlInput').value)) ? t('copied') : t('copyFailed')); };
    $('shareCopyRecordBtn').onclick = async () => { showToast((await safeCopyText(state ? Core.exportRecord(state) : '')) ? t('copied') : t('copyFailed')); };
    $('shareNativeBtn').onclick = () => {
      try { if (navigator.share) navigator.share({ title: t('appTitle'), url: $('shareUrlInput').value }).catch(() => {}); } catch { /* ignore */ }
    };

    document.addEventListener('keydown', ev => {
      if (ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      if (ev.key === '?') { const hd = $('helpDialog'); if (hd && !hd.open) hd.showModal(); return; }
      if (ui.curtainSeat >= 0 || !state || state.ended || ui.p2pWaitingLobby) return;
      const viewerSeat = currentViewerSeat();
      if (viewerSeat !== state.turn) return;
      if (state.phase === 'draw') {
        if (ev.key >= '1' && ev.key <= '5') {
          toggleDiscardCard(Number(ev.key) - 1);
        } else if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          const btn = $('drawSubmitBtn');
          if (btn && !btn.disabled) btn.click();
        }
      } else {
        const k = ev.key.toLowerCase();
        if (k === 'f' && $('foldBtn') && !$('foldBtn').disabled) $('foldBtn').click();
        else if (k === 'c' && $('callCheckBtn') && !$('callCheckBtn').disabled) $('callCheckBtn').click();
        else if ((k === 'r' || k === 'b') && $('raiseBetBtn') && !$('raiseBetBtn').disabled) $('raiseBetBtn').click();
      }
    });

    window.addEventListener('error', ev => { if (ev && ev.message) showFatal(ev.message); });
    window.addEventListener('unhandledrejection', ev => { showFatal(ev && ev.reason ? String(ev.reason.message || ev.reason) : 'Unhandled error'); });
    window.addEventListener('beforeunload', () => cleanup({ p2p: true, resetConfirm: true }));
    $('fatalResetBtn').onclick = () => { clearStore(); location.replace(location.href); };
    $('fatalReloadBtn').onclick = () => location.replace(location.href);
  }

  function initSidebarResizer() {
    const resizer = $('paneResizer');
    const shell = document.querySelector('.app-shell');
    if (!resizer || !shell) return;
    const DEFAULT_W = 344;
    const clampW = w => {
      const maxW = Math.max(300, Math.min(640, Math.floor(window.innerWidth * 0.5)));
      return { val: Math.max(300, Math.min(maxW, Math.round(w))), maxW };
    };
    const applyW = (w, persist) => {
      const { val, maxW } = clampW(w);
      shell.style.setProperty('--side-w', val + 'px');
      resizer.setAttribute('aria-valuemax', String(maxW));
      resizer.setAttribute('aria-valuenow', String(val));
      if (persist) { ui.sideWidth = val; persistPrefs(); }
    };
    applyW(ui.sideWidth != null && Number.isFinite(Number(ui.sideWidth)) ? Number(ui.sideWidth) : DEFAULT_W, false);
    window.addEventListener('resize', () => {
      if (window.innerWidth >= 960) applyW(ui.sideWidth != null && Number.isFinite(Number(ui.sideWidth)) ? Number(ui.sideWidth) : DEFAULT_W, false);
    });
    let dragging = false;
    resizer.addEventListener('pointerdown', e => {
      if (window.innerWidth < 960) return;
      dragging = true;
      document.body.classList.add('resizing-sidebar');
      try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
    });
    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      const rect = shell.getBoundingClientRect();
      const raw = document.documentElement.dir === 'rtl' ? (e.clientX - rect.left - 8) : (rect.right - e.clientX - 8);
      applyW(raw, false);
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('resizing-sidebar');
      const cur = Number(resizer.getAttribute('aria-valuenow')) || DEFAULT_W;
      applyW(cur, true);
    };
    resizer.addEventListener('pointerup', endDrag);
    resizer.addEventListener('pointercancel', endDrag);
    resizer.addEventListener('dblclick', () => applyW(DEFAULT_W, true));
    resizer.addEventListener('keydown', e => {
      const cur = Number(resizer.getAttribute('aria-valuenow')) || DEFAULT_W;
      const step = e.shiftKey ? 32 : 16;
      const rtl = document.documentElement.dir === 'rtl';
      if (e.key === 'ArrowLeft') { e.preventDefault(); applyW(cur + (rtl ? -step : step), true); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); applyW(cur + (rtl ? step : -step), true); }
      else if (e.key === 'Home') { e.preventDefault(); applyW(300, true); }
      else if (e.key === 'End') { e.preventDefault(); applyW(640, true); }
    });
  }

  function showFatal(msg) {
    const ov = $('fatalOverlay');
    if (!ov) return;
    $('fatalMsg').textContent = String(msg).slice(0, 220);
    ov.hidden = false;
  }

  function checkDeepLinks() {
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const q = new URLSearchParams(location.search);
    const encRules = hash.get('rules');
    if (encRules) rules = Core.decodeRulesParam(encRules);
    const pzId = hash.get('puzzle');
    if (pzId && Core.PUZZLES.some(p => p.id === pzId)) { loadPuzzle(pzId); return true; }
    const rm = P2P ? P2P.normalizeRoomCode(q.get('room')) : '';
    if (rm.length === 4) {
      populateModeDialog();
      $('joinRoomInput').value = rm;
      ui.modalModeDraft = 'p2p';
      for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b.dataset.mode === 'p2p');
      $('p2pLobbyBox').hidden = false;
      $('modeDialog').showModal();
    }
    return false;
  }

  window.drawCanReload = () => !state || state.ended;
  window.DrawApp = {
    getState: () => ({
      rulesTag: Core.ruleShortTag(rules),
      gameMode: rules.gameMode,
      jokerBug: rules.jokerBug,
      playerCount: rules.playerCount,
      phase: state ? state.phase : '',
      turn: state ? state.turn : -1,
      pot: state ? Core.totalPotAmount(state.players, state.carriedPot) : 0,
      carriedPot: state ? state.carriedPot : 0,
      draftBet: ui.draftBet,
      selectedDiscards: [...ui.selectedDiscards],
      redoCount: ui.redoStack.length,
      undoCount: ui.undoStack.length,
      room: ui.roomCode,
      ended: Boolean(state && state.ended),
      reshuffleCount: state ? state.reshuffleCount : 0
    }),
    loadPuzzle,
    startNewHand,
    startPassPlay: count => {
      ui.mode = 'local';
      rules = Core.normalizeRules(Object.assign({}, rules, { playerCount: Math.max(2, Math.min(6, count || 2)) }));
      const startChips = rules.buyInBB * rules.bb;
      seatTemplates = [];
      for (let i = 0; i < rules.playerCount; i++) {
        seatTemplates.push({ seat: i, name: 'Player ' + (i + 1), isAI: false, aiLevel: ui.aiLevel, stack: startChips, buyIn: startChips });
      }
      startNewHand({ rules, freshSeats: true, seats: seatTemplates });
      ui.curtainSeat = state.turn;
      renderAll();
    },
    startLocalP2P: opts => connectP2P(Object.assign({ transportMode: 'local' }, opts || {})),
    startP2PRound
  };

  function boot() {
    applyAppearance();
    bindEvents();
    applyLanguage(resolveInitialLang());
    if (!checkDeepLinks()) startNewHand({ freshSeats: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
