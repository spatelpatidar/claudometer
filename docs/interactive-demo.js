/*
 * Interactive demo for the usage-strip mock ("What the colors mean" section).
 *
 * Visitors can play with it:
 *   - Free plan / Paid plan pill (Paid by default). Free shows only the session and
 *     weekly bars and the token counter; the model cap bars are hidden.
 *   - "+" menu: attach a file, turn on Web search, turn on Extended thinking
 *   - Manual / Auto permission mode. Manual: Claude asks "Allow / Deny" before it
 *     acts. Auto: Claude goes ahead without asking.
 *   - model picker (Opus, Sonnet, Haiku)
 *   - type a message and press Send (or Enter): session, weekly and Opus-weekly
 *     usage go up, the bars change colour at 50% / 80%, and the limit forecast and
 *     "msgs left" update. Tools and attachments make a message cost more.
 *   - on the paid plan the strip has a bar for every model cap (Fable 5,
 *     Opus, Sonnet, Claude Design), used or not. A cap nobody has used yet is 0% and
 *     says "Not yet used"; sending with a model raises that model's cap. Haiku has
 *     no weekly cap of its own, and nothing raises Claude Design.
 *   - the token counter at the top right grows with every message. Its small bar
 *     is green under 50% of the context, amber from 50% and red from 80%, like the
 *     usage bars, and the "cached for" timer restarts at 5:00 and counts down.
 *
 * State lives only in memory. Nothing is written to localStorage, cookies or the
 * network, and attached files are never read or uploaded (only the file name is
 * shown), so reloading the page always resets the demo to its starting values.
 *
 * Progressive enhancement: with JavaScript off, or before this runs, the mock is
 * exactly the static picture it was. Nothing is restyled; the demo only adds
 * pointer cursors, focus rings, and the menus / chips that appear on interaction.
 */
(function () {
  'use strict';

  var stage = document.querySelector('.stage');
  if (!stage) return;

  var composer = stage.querySelector('.composer');
  var txt      = stage.querySelector('.c-text');
  var modeEl   = stage.querySelector('.c-mode');
  var modelEl  = stage.querySelector('.c-model');
  var sendEl   = stage.querySelector('.c-send');
  var btns     = stage.querySelectorAll('.c-btn');          // [0] = "+", [1] = mic
  var segS     = stage.querySelector('.seg-s');
  var weekly   = stage.querySelectorAll('.seg-w');
  var limitNode = document.getElementById('mockLimit');
  /* token counter + cache timer (top right of the strip); optional, the rest works without them */
  var tkEl      = document.getElementById('mockTokens');
  var tokBar    = document.getElementById('mockTokBar');
  var cacheWrap = document.getElementById('mockCacheWrap');
  var cacheEl   = document.getElementById('mockCache');
  var hasTokens = !!(tkEl && tokBar && cacheWrap && cacheEl);
  if (!composer || !txt || !modeEl || !modelEl || !sendEl || btns.length < 2 || !segS || weekly.length < 1 || !limitNode) return;
  var plusEl = btns[0], micEl = btns[1];
  var segW = weekly[0];
  var CAPS = [                                                // the model bars, in the extension's order
    { key: 'f', name: 'Fable 5 weekly', seg: document.getElementById('mockCapFable') },
    { key: 'o', name: 'Opus weekly',    seg: document.getElementById('mockCapOpus') },
    { key: 'n', name: 'Sonnet weekly',  seg: document.getElementById('mockCapSonnet') },
    { key: 'd', name: 'Claude Design',  seg: document.getElementById('mockCapDesign') }
  ];
  if (CAPS.some(function (c) { return !c.seg; })) return;
  var limitSeg = limitNode.parentNode;
  var msgsSeg = limitSeg.nextElementSibling;

  /* ---------- demo numbers (not real limits) ---------- */
  var MODELS = [
    // session %, weekly %, Fable / Opus / Sonnet weekly % per message, tokens per message
    { name: 'Fable 5',    hint: 'Most powerful', s: 12,  w: 1.8, f: 3.5, o: 0,   n: 0,   t: 18000 },
    { name: 'Opus 5.5',   hint: 'Most capable',  s: 9,   w: 1.2, f: 0,   o: 1.5, n: 0,   t: 14000 },
    { name: 'Sonnet 5.5', hint: 'Balanced',      s: 4,   w: 0.6, f: 0,   o: 0,   n: 4.5, t: 9000 },
    { name: 'Haiku 5.5',  hint: 'Fastest',       s: 1.5, w: 0.2, f: 0,   o: 0,   n: 0,   t: 5000 }    // Haiku has no weekly cap of its own
  ];
  var SONNET = 2;                                             // the model the demo starts on
  var EXTRA = { search: 2, think: 3, file: 1.5 };             // extra session % per message
  var EXTRA_TOKENS = { search: 15000, think: 25000, file: 30000 };   // extra tokens per message
  var CONTEXT = 200000;                                       // the context window the token bar is measured against
  var CACHE_TTL = 300;                                        // seconds the prompt cache stays warm after a message
  var START = { s: 42, w: 63, f: null, o: 88, n: 41, d: null, tokens: 21328, cache: 222 };    // same numbers as the static mock
  var st = { s: START.s, w: START.w, f: START.f, o: START.o, n: START.n, d: START.d, tokens: START.tokens, cache: START.cache, model: SONNET, auto: false, search: false, think: false, files: [], pending: false, free: false };

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var status = function (p) { p = Math.round(p); return p >= 80 ? 'crit' : p >= 50 ? 'warn' : 'safe'; };
  var clock = function (mins) {
    try { return new Date(Date.now() + mins * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return ''; }
  };
  var extras = function () { return (st.search ? EXTRA.search : 0) + (st.think ? EXTRA.think : 0) + st.files.length * EXTRA.file; };
  var extraTokens = function () { return (st.search ? EXTRA_TOKENS.search : 0) + (st.think ? EXTRA_TOKENS.think : 0) + st.files.length * EXTRA_TOKENS.file; };
  var mmss = function (sec) { return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2); };

  /* ---------- styles (interaction affordances only) ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.stage .seg[hidden]{display:none}' +
    /* phones: two pills share the row, so drop the decorative icons and let the row wrap if it still does not fit */
    '@media (max-width:560px){html .stage .c-right{flex-wrap:wrap}html .stage .c-model>svg:first-child,html .stage .c-btn[title="Voice input"]{display:none}}' +
    '@media (max-width:420px){html .stage .c-mode span{padding:3px 5px}html .stage .c-right,html .stage .c-bar{gap:3px}html .stage .c-model{font-size:10.5px}}' +
    '.stage .composer{position:relative}' +
    '.stage .c-text{outline:none;cursor:text;word-break:break-word;white-space:pre-wrap}' +
    '.stage .c-text:empty::before{content:attr(data-ph)}' +
    '.stage .c-text.has{color:var(--mock-ink)}' +
    '.stage .c-mode span{cursor:pointer;transition:background-color .2s,color .2s}' +
    '.stage .c-mode span:not(.on):hover{color:var(--mock-ink)}' +
    '.stage .c-plus{cursor:pointer;transition:background-color .2s,color .2s}' +
    '.stage .c-plus svg{transition:transform .25s}' +
    '.stage .c-plus:hover,.stage .c-plus[aria-expanded="true"]{background:var(--mock-track);color:var(--mock-ink)}' +
    '.stage .c-plus[aria-expanded="true"] svg{transform:rotate(45deg)}' +
    '.stage .c-model{position:relative;cursor:pointer;border-radius:8px;transition:color .2s}' +
    '.stage .c-model:hover{color:var(--mock-ink)}' +
    '.stage .c-model .chev{transition:transform .25s}' +
    '.stage .c-model[aria-expanded="true"] .chev{transform:rotate(180deg)}' +
    '.stage .c-send{cursor:pointer;transition:filter .2s,transform .2s,opacity .2s}' +
    '.stage .c-send:hover{filter:brightness(1.08)}' +
    '.stage .c-send:active{transform:scale(.92)}' +
    '.stage .c-send[aria-disabled="true"]{opacity:.45;cursor:not-allowed;filter:none}' +
    '.stage .c-mode span:focus-visible,.stage .c-plus:focus-visible,.stage .c-model:focus-visible,.stage .c-send:focus-visible,' +
      '.stage .c-opt:focus-visible,.stage .c-chip i:focus-visible,.stage .c-ask button:focus-visible{outline:2px solid #d97757;outline-offset:2px}' +
    '.stage .bar i{transition:width .6s cubic-bezier(.2,.7,.2,1),background-color .4s}' +
    '.stage .pct{transition:color .4s}' +
    /* popovers: model menu, "+" menu and the permission prompt share one look */
    '.stage .c-menu,.stage .c-ask{position:absolute;z-index:5;padding:6px;border:1px solid var(--mock-line);border-radius:14px;' +
      'background:var(--mock-bg);box-shadow:0 18px 40px -12px var(--shadow);font-size:14px;font-weight:600;color:var(--mock-ink)}' +
    '.stage .c-menu{min-width:208px}' +
    '.stage .c-menu[hidden],.stage .c-ask[hidden]{display:none}' +
    '.stage .c-opt{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px 10px;border-radius:9px;cursor:pointer;white-space:nowrap}' +
    '.stage .c-opt small{font-size:12px;font-weight:500;color:var(--mock-muted)}' +
    '.stage .c-opt:hover,.stage .c-opt:focus{background:var(--mock-track)}' +
    '.stage .c-opt[aria-selected="true"]::after,.stage .c-opt[aria-checked="true"]::after{content:"\\2713";margin-left:4px;color:#d97757}' +
    /* permission prompt */
    '.stage .c-ask{width:min(300px,calc(100% - 16px));padding:14px}' +
    '.stage .c-ask b{display:block;font-size:14px;margin-bottom:4px}' +
    '.stage .c-ask p{margin:0 0 12px;font-size:13px;font-weight:500;line-height:1.45;color:var(--mock-muted)}' +
    '.stage .c-ask .row{display:flex;gap:8px;justify-content:flex-end}' +
    '.stage .c-ask button{font:inherit;font-size:13px;font-weight:600;padding:6px 14px;border-radius:9px;cursor:pointer;' +
      'border:1px solid var(--mock-line);background:transparent;color:var(--mock-ink);transition:filter .2s,background-color .2s}' +
    '.stage .c-ask button:hover{background:var(--mock-track)}' +
    '.stage .c-ask button.ok{background:#d97757;border-color:#d97757;color:#fff}' +
    '.stage .c-ask button.ok:hover{filter:brightness(1.08);background:#d97757}' +
    /* chips (attachments / tools): only exist while something is on */
    '.stage .c-chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:-14px}' +
    '.stage .c-chips[hidden]{display:none}' +
    '.stage .c-chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:3px 6px 3px 11px;border:1px solid var(--mock-track);border-radius:999px;' +
      'font-size:13px;font-weight:600;color:var(--mock-muted)}' +
    '.stage .c-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px}' +
    '.stage .c-chip i{font-style:normal;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;cursor:pointer;line-height:1}' +
    '.stage .c-chip i:hover{background:var(--mock-track);color:var(--mock-ink)}' +
    '.stage .c-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}';
  document.head.appendChild(css);

  /* ---------- accessibility: it is a working control now, not a picture ---------- */
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', 'Interactive demo of the Claudometer usage strip. Add tools with the plus button, choose Manual or Auto permissions and a model, then send a message to see the usage bars, the token counter and the cache timer change. It resets when you reload the page.');
  var strip = stage.querySelector('.strip'); strip && strip.removeAttribute('aria-hidden');
  composer.removeAttribute('aria-hidden');
  micEl.setAttribute('aria-hidden', 'true');                  // the mic stays decorative

  var live = document.createElement('div');
  live.className = 'c-sr'; live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
  stage.appendChild(live);
  var say = function (m) { live.textContent = ''; setTimeout(function () { live.textContent = m; }, 30); };

  /* ---------- Free / Paid plan pill (Paid is the default) ---------- */
  var planEl = document.createElement('span');
  planEl.className = 'c-mode c-plan';                         // same look and sizes as Manual / Auto
  planEl.setAttribute('role', 'radiogroup'); planEl.setAttribute('aria-label', 'Plan');
  var planBtns = ['Free', 'Paid'].map(function (label, i) {
    var o = document.createElement('span');
    o.textContent = label; o.setAttribute('role', 'radio'); o.setAttribute('title', label + ' plan');
    o.addEventListener('click', function () { setFree(i === 0); });
    o.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFree(i === 0); }
      else if (/^Arrow/.test(e.key)) { e.preventDefault(); setFree(!st.free); planBtns[st.free ? 0 : 1].focus(); }
    });
    planEl.appendChild(o); return o;
  });
  modeEl.parentNode.insertBefore(planEl, modeEl);             // inside the chat box, next to Manual / Auto
  function setFree(on) {
    st.free = on; closeAll(); closeAsk(); render();
    say(on ? 'Free plan. Showing session, weekly and tokens.' : 'Paid plan. Model caps are shown too.');
  }

  /* ---------- text field: real editing, placeholder identical to the original ---------- */
  txt.setAttribute('data-ph', (txt.textContent || 'Reply to Claude...').trim());
  txt.textContent = '';
  txt.setAttribute('contenteditable', 'true');
  txt.setAttribute('role', 'textbox');
  txt.setAttribute('aria-multiline', 'true');
  txt.setAttribute('aria-label', 'Message Claude');
  txt.setAttribute('spellcheck', 'false');
  txt.addEventListener('input', function () {
    if (!txt.textContent.trim()) txt.innerHTML = '';
    if (txt.textContent.length > 600) txt.textContent = txt.textContent.slice(0, 600);
    txt.classList.toggle('has', !!txt.textContent);
  });
  txt.addEventListener('paste', function (e) {                // plain text only
    e.preventDefault();
    var t = (e.clipboardData || window.clipboardData).getData('text') || '';
    document.execCommand('insertText', false, t.replace(/\r?\n/g, ' '));
  });
  txt.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
  });
  composer.addEventListener('mousedown', function (e) {       // clicking blank composer space focuses the field
    if (e.target === composer) { e.preventDefault(); txt.focus(); }
  });

  /* ---------- popover plumbing ---------- */
  var openY = 0;
  function popover(cls, role, label) {
    var el = document.createElement('div');
    el.className = cls; el.setAttribute('role', role); el.setAttribute('aria-label', label); el.hidden = true;
    composer.appendChild(el); return el;
  }
  function place(pop, anchor, alignRight) {                   // opens upward, over the strip
    var c = composer.getBoundingClientRect(), a = anchor.getBoundingClientRect(), w = pop.offsetWidth;
    var left = alignRight ? a.right - c.left - w : a.left - c.left;
    pop.style.left = clamp(left, 8, Math.max(8, c.width - w - 8)) + 'px';
    pop.style.bottom = (c.bottom - a.top + 8) + 'px';
    openY = scrollY;
  }
  function wireItems(items, close) {                          // arrow-key navigation shared by both menus
    items.forEach(function (o, i) {
      o.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i + items.length - 1) % items.length].focus(); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.click(); }
        else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(true); }
      });
    });
  }

  /* ---------- "+" menu: attach a file, web search, extended thinking ---------- */
  plusEl.classList.add('c-plus');
  plusEl.setAttribute('role', 'button'); plusEl.setAttribute('tabindex', '0');
  plusEl.setAttribute('aria-label', 'Add files and tools');
  plusEl.setAttribute('aria-haspopup', 'menu'); plusEl.setAttribute('aria-expanded', 'false');
  plusEl.setAttribute('title', 'Add files and tools');

  var plusMenu = popover('c-menu', 'menu', 'Add files and tools');
  var fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.multiple = true; fileInput.style.display = 'none'; fileInput.setAttribute('aria-hidden', 'true');
  composer.appendChild(fileInput);

  var itemFile = mkItem('menuitem', 'Add files or photos', '');
  var itemSearch = mkItem('menuitemcheckbox', 'Web search', '+2%');
  var itemThink = mkItem('menuitemcheckbox', 'Extended thinking', '+3%');
  function mkItem(role, label, hint) {
    var o = document.createElement('div');
    o.className = 'c-opt'; o.setAttribute('role', role); o.setAttribute('tabindex', '-1');
    if (role === 'menuitemcheckbox') o.setAttribute('aria-checked', 'false');
    o.innerHTML = '<span>' + label + '</span>' + (hint ? '<small>' + hint + '</small>' : '');
    plusMenu.appendChild(o); return o;
  }
  var plusItems = [itemFile, itemSearch, itemThink];
  wireItems(plusItems, closePlus);

  function openPlus() {
    closeModel(); closeAsk();
    plusMenu.hidden = false; place(plusMenu, plusEl, false);
    plusEl.setAttribute('aria-expanded', 'true');
  }
  function closePlus(refocus) {
    if (plusMenu.hidden) return;
    plusMenu.hidden = true; plusEl.setAttribute('aria-expanded', 'false');
    if (refocus) plusEl.focus();
  }
  plusEl.addEventListener('click', function () { plusMenu.hidden ? openPlus() : closePlus(); });
  plusEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); openPlus(); itemFile.focus(); }
    else if (e.key === 'Escape') closePlus();
  });

  itemFile.addEventListener('click', function () { closePlus(); fileInput.click(); });
  fileInput.addEventListener('change', function () {          // only the name is kept; the file is never read
    Array.prototype.forEach.call(fileInput.files || [], function (f) {
      if (st.files.length < 4) st.files.push({ name: f.name });
    });
    fileInput.value = '';
    renderChips(); render();
    say(st.files.length + (st.files.length === 1 ? ' file' : ' files') + ' attached.');
    txt.focus();
  });
  itemSearch.addEventListener('click', function () { closePlus(true); st.search = !st.search; itemSearch.setAttribute('aria-checked', st.search); renderChips(); render(); say('Web search ' + (st.search ? 'on' : 'off') + '.'); });
  itemThink.addEventListener('click', function () { closePlus(true); st.think = !st.think; itemThink.setAttribute('aria-checked', st.think); renderChips(); render(); say('Extended thinking ' + (st.think ? 'on' : 'off') + '.'); });

  /* ---------- chips for whatever is attached / switched on ---------- */
  var chips = document.createElement('div');
  chips.className = 'c-chips'; chips.hidden = true;
  composer.insertBefore(chips, txt);
  function chip(label, onRemove) {
    var c = document.createElement('div'); c.className = 'c-chip';
    var t = document.createElement('span'); t.textContent = label; t.title = label;
    var x = document.createElement('i'); x.textContent = '\u00d7'; x.setAttribute('role', 'button'); x.setAttribute('tabindex', '0'); x.setAttribute('aria-label', 'Remove ' + label);
    x.addEventListener('click', onRemove);
    x.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRemove(); } });
    c.appendChild(t); c.appendChild(x); return c;
  }
  function renderChips() {
    chips.innerHTML = '';
    st.files.forEach(function (f, i) {
      chips.appendChild(chip(f.name, function () { st.files.splice(i, 1); renderChips(); render(); }));
    });
    if (st.search) chips.appendChild(chip('Web search', function () { st.search = false; itemSearch.setAttribute('aria-checked', 'false'); renderChips(); render(); }));
    if (st.think) chips.appendChild(chip('Extended thinking', function () { st.think = false; itemThink.setAttribute('aria-checked', 'false'); renderChips(); render(); }));
    chips.hidden = !chips.children.length;
  }

  /* ---------- Manual / Auto = permission mode ---------- */
  var modeBtns = modeEl.children;
  modeEl.setAttribute('role', 'radiogroup'); modeEl.setAttribute('aria-label', 'Permission mode');
  var MODE_HINT = ['Manual: Claude asks before it takes actions', 'Auto: Claude goes ahead without asking'];
  Array.prototype.forEach.call(modeBtns, function (b, i) {
    b.setAttribute('role', 'radio'); b.setAttribute('tabindex', '0'); b.setAttribute('title', MODE_HINT[i]);
    b.addEventListener('click', function () { setAuto(i === 1); });
    b.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAuto(i === 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setAuto(!st.auto); modeBtns[st.auto ? 1 : 0].focus(); }
    });
  });
  function setAuto(on) {
    st.auto = on; closeAll(); render();
    say(on ? 'Auto mode. Claude will go ahead without asking.' : 'Manual mode. Claude will ask before it acts.');
  }

  /* ---------- model label + picker (independent of the mode) ---------- */
  var nameEl;
  (function () {                                              // wrap the bare text node so it can be updated
    var n = modelEl.firstChild;
    while (n && !(n.nodeType === 3 && n.nodeValue.trim())) n = n.nextSibling;
    nameEl = document.createElement('span');
    nameEl.textContent = n ? n.nodeValue.trim() : MODELS[st.model].name;
    if (n) modelEl.replaceChild(nameEl, n); else modelEl.insertBefore(nameEl, modelEl.querySelector('.chev'));
  })();
  modelEl.setAttribute('role', 'button'); modelEl.setAttribute('tabindex', '0');
  modelEl.setAttribute('aria-haspopup', 'listbox'); modelEl.setAttribute('aria-expanded', 'false');
  modelEl.setAttribute('aria-label', 'Model');
  var chev = modelEl.querySelector('.chev'); chev && chev.setAttribute('aria-hidden', 'true');

  var menu = popover('c-menu', 'listbox', 'Choose a model');
  var opts = MODELS.map(function (m, i) {
    var o = document.createElement('div');
    o.className = 'c-opt'; o.setAttribute('role', 'option'); o.setAttribute('tabindex', '-1');
    o.innerHTML = '<span>' + m.name + '</span><small>' + m.hint + '</small>';
    o.addEventListener('click', function () { st.model = i; closeModel(true); render(); say('Model: ' + m.name + '.'); });
    menu.appendChild(o); return o;
  });
  wireItems(opts, closeModel);

  function openModel() {
    closePlus(); closeAsk();
    opts.forEach(function (o, i) { o.setAttribute('aria-selected', i === st.model ? 'true' : 'false'); });
    menu.hidden = false; place(menu, modelEl, false);
    modelEl.setAttribute('aria-expanded', 'true');
  }
  function closeModel(refocus) {
    if (menu.hidden) return;
    menu.hidden = true; modelEl.setAttribute('aria-expanded', 'false');
    if (refocus) modelEl.focus();
  }
  modelEl.addEventListener('click', function () { menu.hidden ? openModel() : closeModel(); });
  modelEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); openModel(); opts[st.model].focus(); }
    else if (e.key === 'Escape') closeModel();
  });

  /* ---------- Manual mode: permission prompt ---------- */
  var ask = popover('c-ask', 'alertdialog', 'Permission needed');
  ask.innerHTML = '<b>Allow Claude to continue?</b><p></p><div class="row"><button type="button" class="no">Deny</button><button type="button" class="ok">Allow</button></div>';
  var askText = ask.querySelector('p'), btnNo = ask.querySelector('.no'), btnOk = ask.querySelector('.ok');
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function describe() {
    var a = [];
    if (st.search) a.push('search the web');
    if (st.files.length) a.push('read ' + (st.files.length === 1 ? st.files[0].name : st.files.length + ' files'));
    if (st.think) a.push('think it through step by step');
    return a.length ? 'Claude wants to ' + list(a) + ' to answer your message.'
                    : 'Claude wants to go ahead and answer your message, using any tools it needs.';
  }
  function openAsk() {
    closePlus(); closeModel();
    st.pending = true; askText.textContent = describe();
    ask.hidden = false; place(ask, sendEl, true);
    btnOk.focus();
    say('Permission needed. ' + askText.textContent + ' Allow or deny.');
  }
  function closeAsk() {
    if (ask.hidden) return;
    ask.hidden = true; st.pending = false;
  }
  btnOk.addEventListener('click', function () { closeAsk(); commit(); });
  btnNo.addEventListener('click', function () { closeAsk(); txt.focus(); say('Denied. Nothing was sent, no usage was used.'); });
  ask.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); btnNo.click(); }
    else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === btnOk ? btnNo : btnOk).focus(); }
  });

  function closeAll() { closePlus(); closeModel(); }
  document.addEventListener('mousedown', function (e) {
    var t = e.target;
    if (!plusMenu.hidden && !plusMenu.contains(t) && !plusEl.contains(t)) closePlus();
    if (!menu.hidden && !menu.contains(t) && !modelEl.contains(t)) closeModel();
    if (!ask.hidden && !ask.contains(t) && !sendEl.contains(t)) btnNo.click();
  });
  addEventListener('scroll', function () { if (Math.abs(scrollY - openY) > 40) closeAll(); }, { passive: true });   // ignore tiny drift
  addEventListener('resize', closeAll);

  /* ---------- sending ---------- */
  var blocked = function () { return st.s >= 100 || st.w >= 100; };
  sendEl.setAttribute('role', 'button'); sendEl.setAttribute('tabindex', '0'); sendEl.setAttribute('aria-label', 'Send message');
  sendEl.addEventListener('click', sendMessage);
  sendEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sendMessage(); } });

  function sendMessage() {
    if (st.pending) return;
    var text = txt.textContent.trim();
    if (!text) { txt.focus(); return; }
    if (blocked()) { say('Limit reached. Reload the page to reset the demo.'); return; }
    if (st.auto) commit();                                    // Auto: no questions asked
    else openAsk();                                           // Manual: ask first
  }
  function commit() {
    var m = MODELS[st.model], x = extras();
    st.s = clamp(st.s + m.s + x, 0, 100);
    st.w = clamp(st.w + m.w + x * 0.1, 0, 100);
    if (!st.free && m.f) st.f = clamp((st.f || 0) + m.f, 0, 100);
    if (!st.free && m.o) st.o = clamp(st.o + m.o, 0, 100);
    if (!st.free && m.n) st.n = clamp(st.n + m.n, 0, 100);
    st.tokens = clamp(st.tokens + m.t + extraTokens() + txt.textContent.trim().length * 3, 0, CONTEXT);
    st.cache = CACHE_TTL;                                     // a new message warms the cache again
    txt.innerHTML = ''; txt.classList.remove('has');
    st.files = []; renderChips();                             // attachments are used up; tool toggles stay on
    render();
    say((st.auto ? 'Auto mode, sent without asking. ' : 'Allowed. ') + 'Sent with ' + m.name + '. Session ' + Math.round(st.s) +
        ' percent, weekly ' + Math.round(st.w) + ' percent' + capSummary() + '. About ' + msgsLeft() + ' messages left. ' +
        Math.round(st.tokens / 1000) + ' thousand tokens in the chat.');
    txt.focus();
  }

  /* ---------- paint the strip from the state ---------- */
  function capSummary() {                                     // for the screen reader: the model caps that have been used
    return CAPS.filter(function (c) { return !st.free && st[c.key] !== null; })
      .map(function (c) { return ', ' + c.name.toLowerCase() + ' ' + Math.round(st[c.key]) + ' percent'; }).join('');
  }
  function paintCap(c) {                                      // a cap nobody has used yet is 0% and says so
    var v = st[c.key], tm = c.seg.querySelector('.tm');
    paint(c.seg, v === null ? 0 : v);
    if (tm) tm.textContent = v === null ? 'Not yet used' : '2d 23h';
  }
  function paint(seg, p) {
    seg.setAttribute('data-s', status(p));
    seg.querySelector('.bar i').style.setProperty('--v', p.toFixed(1));
    seg.querySelector('.pct').textContent = Math.round(p) + '%';
  }
  function paintTokens() {                                    // token count + colored bar, same thresholds as the usage bars
    if (!hasTokens) return;
    var p = st.tokens / CONTEXT * 100, full = p >= 99.5;
    tkEl.textContent = '~' + Math.round(st.tokens).toLocaleString() + ' tokens';
    tkEl.style.opacity = full ? '.5' : '';
    tokBar.hidden = full;                                     // like the extension: no bar once the context is full
    tokBar.setAttribute('data-s', status(p));
    tokBar.querySelector('i').style.setProperty('--v', p.toFixed(1));
    paintCache();
  }
  function paintCache() {
    if (!hasTokens) return;
    cacheWrap.hidden = st.cache <= 0;
    cacheEl.textContent = mmss(Math.max(0, st.cache));
  }
  if (hasTokens) {                                            // the cache timer counts down by itself
    setInterval(function () { if (st.cache > 0) { st.cache -= 1; paintCache(); } }, 1000);
  }
  function msgsLeft() { return Math.max(0, Math.floor((100 - st.s) / (MODELS[st.model].s + extras()))); }
  function render() {
    if (typeof hideTip === 'function') hideTip();             // a card for a bar that is being redrawn would be left hanging
    paint(segS, st.s); paint(segW, st.w);
    CAPS.forEach(paintCap);
    CAPS.forEach(function (c) { c.seg.hidden = st.free; });
    planBtns.forEach(function (b, i) {
      var on = (i === 0) === st.free;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
    });
    paintTokens();

    if (st.s >= 100) limitSeg.textContent = 'limit reached';
    else {
      var eta = Math.max(1, Math.round(39 * (100 - st.s) / (100 - START.s)));   // 39 min at the starting 42%
      limitSeg.innerHTML = 'limit ~<span id="mockLimit">' + clock(eta) + '</span> (' + eta + 'm)';
    }
    msgsSeg.textContent = '\u2248 ' + msgsLeft() + ' msgs left';

    nameEl.textContent = MODELS[st.model].name;
    Array.prototype.forEach.call(modeBtns, function (b, i) {
      var on = (i === 1) === st.auto;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    sendEl.setAttribute('aria-disabled', blocked() ? 'true' : 'false');
  }

  /* ---- hover card: what the extension shows when you hover a bar or the token counter ---- */
  var tip = document.createElement('div');
  tip.className = 'stage-tip'; tip.setAttribute('aria-hidden', 'true');
  document.body.appendChild(tip);
  var brandImg = stage.querySelector('.brand img');
  var tipTimer;
  function hideTip() { clearTimeout(tipTimer); tip.style.opacity = '0'; }
  function showTip(el, title, lines) {
    tip.innerHTML = '';
    var h = document.createElement('div'); h.className = 'h';
    if (brandImg) { var im = document.createElement('img'); im.src = brandImg.getAttribute('src'); im.alt = ''; h.appendChild(im); }
    h.appendChild(document.createTextNode('Claudometer')); tip.appendChild(h);
    var t = document.createElement('div'); t.className = 't'; t.textContent = title; tip.appendChild(t);
    lines.forEach(function (text) { var l = document.createElement('div'); l.className = 'l'; l.textContent = text; tip.appendChild(l); });
    var r = el.getBoundingClientRect(), w = tip.offsetWidth, hgt = tip.offsetHeight;
    var left = Math.max(10, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 10));
    var strip = stage.querySelector('.strip');                // above the whole strip, so it never covers the logo or the token counter
    var top = Math.min(r.top, strip ? strip.getBoundingClientRect().top : r.top) - hgt - 8;
    if (top < 10) top = r.bottom + 10;                        // no room above: go below
    tip.style.left = left + 'px'; tip.style.top = top + 'px'; tip.style.opacity = '1';
  }
  function bindTip(el, build) {
    var press;
    el.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'touch') { var c = build(); showTip(el, c[0], c[1]); } });
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('pointerdown', function (e) {         // phones: press and hold
      if (e.pointerType !== 'touch') return;
      clearTimeout(press); press = setTimeout(function () { var c = build(); showTip(el, c[0], c[1]); tipTimer = setTimeout(hideTip, 3000); }, 450);
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) { el.addEventListener(ev, function () { clearTimeout(press); }); });
  }
  var text = function (id) { var n = document.getElementById(id); return n ? n.textContent : ''; };
  var pct = function (v) { return Math.round(v) + '%'; };
  // the same rule and wording as the extension: an even pace only means something once a quarter of the window has gone
  var pace = function (v, even) {
    if (even >= 25 && v < 100) return (v > even ? 'Ahead of' : 'Within') + ' an even pace (' + even + '% by now)';
    return 'Even pace to the reset: ' + even + '% by now';
  };
  bindTip(segS, function () {
    var lines = [];
    if (st.s < 100) lines.push('At this pace: limit at ~' + text('mockLimit') + ' (resets ' + text('mockReset') + ')');
    lines.push(msgsSeg.textContent.trim() + ': Estimated from your last 5 messages; varies with model and length');
    lines.push(pace(st.s, 53));
    return ['Session: ' + pct(st.s) + ' used, resets in 2h 23m (' + text('mockReset') + ')', lines];
  });
  bindTip(segW, function () {
    return ['Weekly: ' + pct(st.w) + ' used, resets in 2d 23h (' + text('mockWReset') + ')', [pace(st.w, 57)]];
  });
  CAPS.forEach(function (c) {
    bindTip(c.seg, function () {
      var v = st[c.key];
      return v === null ? [c.name + ': 0% used', ['Not yet used']] : [c.name + ': ' + pct(v) + ' used, resets in 2d 23h (' + text('mockWReset') + ')', []];
    });
  });
  if (hasTokens) {
    var sizeCard = function () {
      return ['Conversation size', [
        'Approximate tokens (excludes system prompt).',
        'Uses a generic tokenizer, may differ from Claude\u2019s count.',
        'Becomes invalid after context compaction.',
        'Bar scale: 200k tokens (Claude\u2019s maximum context length, will compact before then).'
      ]];
    };
    bindTip(tkEl, sizeCard); bindTip(tokBar, sizeCard);
  }

  render();   // identical to the static mock until the visitor does something
})();