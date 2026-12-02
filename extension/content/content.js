// Runs on every page (top frame only). Three jobs:
//   1. put a tab beside a 2FA code field and fill it on click
//   2. notice a setup QR code and offer to add the account
//   3. the snip tool (Alt+Shift+Q): drag a box over a QR code
// Everything it draws lives in a closed shadow root, so the page can neither
// restyle it nor read it. It never receives a secret, only finished codes.
(() => {
  if (window.top !== window) return;
  // After Wardkey is reloaded or updated, a copy of this script left in an open page is cut
  // off from the extension. It notices on its next message and removes itself, so a fresh
  // copy can run beside it. (No page-visible signal is used: a page must not be able to
  // detect Wardkey or stop it.)
  if (globalThis.__wardkey && globalThis.__wardkey.live()) return;
  if (globalThis.__wardkey) globalThis.__wardkey.retire();
  const M = globalThis.LK;
  let dead = false, hostEl = null, tickTimer = 0, watcher = null;
  const live = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };
  function retire() {
    if (dead) return;
    dead = true;
    clearInterval(tickTimer); clearTimeout(timer); clearTimeout(awaitTimer); clearTimeout(cardTimer);
    if (watcher) watcher.disconnect();
    if (cancelSnip) cancelSnip();
    chip = null; card = null;
    if (hostEl) hostEl.remove();
  }
  globalThis.__wardkey = { live: () => !dead && live(), retire: () => retire() };

  const send = msg => new Promise(resolve => {
    if (dead || !live()) { retire(); return resolve({ error: 'gone' }); }
    try {
      chrome.runtime.sendMessage(msg, r => { void chrome.runtime.lastError; resolve(r || { error: 'no-reply' }); });
    } catch (e) { resolve({ error: 'gone' }); }
  });

  // ---------- drawing helpers (no innerHTML: names on QR codes are untrusted) ----------
  const NS = 'http://www.w3.org/2000/svg';
  function E(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function S(tag, attrs, kids) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    (kids || []).forEach(c => e.appendChild(c));
    return e;
  }
  const keyIcon = () => S('svg', { viewBox: '0 0 24 24', class: 'ico', 'aria-hidden': 'true' }, [
    S('circle', { cx: 7.5, cy: 12, r: 4.6, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9 }),
    S('path', { d: 'M12.1 12H22M17.4 12v3.6M20.6 12v2.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9 }),
  ]);

  let hands = [], handsRunning = false;
  function spinHands() {
    hands = hands.filter(h => h.g.isConnected);
    if (!hands.length) { handsRunning = false; return; }
    const now = Date.now();
    for (const h of hands) {
      const span = h.period * 1000, ms = now % span;
      h.g.setAttribute('transform', 'rotate(' + (ms / span * 360).toFixed(1) + ' 50 50)');
      h.g.parentNode.classList.toggle('late', span - ms <= 5000);
    }
    requestAnimationFrame(spinHands);
  }
  function dial(size, period) {
    const g = S('g', {}, [S('line', { x1: 50, y1: 50, x2: 50, y2: 12, class: 'hand' })]);
    const svg = S('svg', { class: 'dial', width: size, height: size, viewBox: '0 0 100 100', 'aria-hidden': 'true' },
      [S('circle', { cx: 50, cy: 50, r: 46, class: 'rim' }), g, S('circle', { cx: 50, cy: 50, r: 9, class: 'hub' })]);
    hands.push({ g, period: period || 30 });
    if (!handsRunning) { handsRunning = true; requestAnimationFrame(spinHands); }
    return svg;
  }
  function codeEl(code) {
    const c = E('span', 'code');
    c.setAttribute('aria-label', 'Code ' + code);
    const half = Math.floor(code.length / 2);
    [...code].forEach((d, i) => { const b = E('b', i === half ? 'gap' : '', d); c.appendChild(b); });
    return c;
  }
  // Shown instead of the digits while every fill has to be confirmed first.
  function maskEl(digits) {
    const c = E('span', 'code masked');
    c.setAttribute('aria-label', 'Hidden until you confirm');
    const n = digits || 6, half = Math.floor(n / 2);
    for (let i = 0; i < n; i++) c.appendChild(E('b', i === half ? 'gap' : '', '\u2022'));
    return c;
  }
  const plate = name => E('span', 'plate', (String(name || '?').trim()[0] || '?').toUpperCase());
  function who(issuer, label) {
    const w = E('span', 'who');
    w.appendChild(E('b', '', issuer));
    if (label) w.appendChild(E('i', '', label));
    return w;
  }

  // ---------- the shadow root ----------
  const CSS = `
:host{all:initial}
.lk{--bg:#121930;--raise:#1a2340;--edge:#2d3964;--ink:#efe9df;--mute:#919bba;--salmon:#de8a50;--salmon-ink:#2b1408;--alarm:#ff6f5b;
  --dim:rgba(7,10,22,.66);--shadow:rgba(5,8,20,.5);
  --f-display:"Wardkey Anybody","Arial Narrow",system-ui,sans-serif;
  --f-body:"Wardkey Onest",system-ui,-apple-system,"Segoe UI",sans-serif;
  --f-mono:"Wardkey Mono",ui-monospace,"SF Mono",Menlo,monospace;
  font:400 14px/1.4 var(--f-body);color:var(--ink);text-align:left;letter-spacing:normal}
*{box-sizing:border-box}
button{font:inherit;color:inherit;cursor:pointer;margin:0}
button:focus-visible{outline:2px solid var(--salmon);outline-offset:2px}
.ico{width:16px;height:16px;flex:none}
.plate{width:28px;height:28px;flex:none;display:grid;place-items:center;border-radius:5px;background:var(--raise);border:1px solid var(--edge);font:700 13px/1 var(--f-display);font-stretch:120%}
.who{display:flex;flex-direction:column;align-items:flex-start;text-align:left;line-height:1.2;min-width:0}
.who b{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}
.who i{font-style:normal;font-size:11px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}
.code{display:inline-flex;font:500 16px/1 var(--f-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.code b{font-weight:inherit}.code b.gap{margin-left:.5em}
.code.masked{color:var(--mute);letter-spacing:.12em}
.dial{flex:none;display:block}
.dial .rim{fill:none;stroke:var(--edge);stroke-width:7}
.dial .hand{stroke:var(--salmon);stroke-width:9}
.dial .hub{fill:var(--salmon)}
.dial.late .hand{stroke:var(--alarm)}.dial.late .hub{fill:var(--alarm)}

.chip{position:fixed;display:flex;align-items:stretch;background:var(--bg);border:1px solid var(--edge);border-radius:5px;box-shadow:0 10px 24px -10px var(--shadow);animation:in .35s cubic-bezier(.2,.9,.2,1) both}
.chip::before{content:"";position:absolute;left:-6px;top:50%;width:10px;height:10px;margin-top:-5px;background:var(--bg);border-left:1px solid var(--edge);border-bottom:1px solid var(--edge);transform:rotate(45deg)}
.chip.below::before{left:18px;top:-6px;margin-top:0;transform:rotate(135deg)}
.chip button{background:none;border:0;display:flex;align-items:center;gap:10px;min-height:42px;padding:0 12px 0 10px;border-radius:4px;position:relative}
.chip button:hover{background:var(--raise)}
.chip .more{border-left:1px solid var(--edge);border-radius:0 4px 4px 0;padding:0 11px;font-size:12px;color:var(--mute)}
.chip .more:hover{color:var(--ink)}
.chip .plain{font-size:13px;font-weight:600}
.chip .done{color:var(--salmon);font-weight:600;font-size:13px}
.chip{border-color:var(--salmon);box-shadow:0 0 0 4px rgba(222,138,80,.18),0 18px 38px -12px var(--shadow);animation:in .35s cubic-bezier(.2,.9,.2,1) both,glow 1.5s ease-out .35s 2}
.chip::before{border-color:var(--salmon)}
.chip button{min-height:54px;gap:12px;padding:0 9px 0 12px}
.chip button:first-child{flex:1}
.chip .plate{width:32px;height:32px;font-size:14px}
.chip .who b{font-size:14.5px}.chip .who i{font-size:12px}
.chip .code{font-size:21px;font-weight:600;margin-left:auto;padding-left:8px}
.chip .go{background:var(--salmon);color:var(--salmon-ink);font:700 13px/1 var(--f-body);padding:10px 14px;border-radius:4px}
.chip button:hover .go{filter:brightness(1.08)}
.chip .plain{font-size:14px}
@keyframes glow{0%{box-shadow:0 0 0 0 rgba(222,138,80,.55),0 18px 38px -12px var(--shadow)}100%{box-shadow:0 0 0 12px rgba(222,138,80,0),0 18px 38px -12px var(--shadow)}}
.menu{position:absolute;left:-1px;top:calc(100% + 6px);min-width:100%;width:max-content;max-width:300px;max-height:240px;overflow:auto;background:var(--bg);border:1px solid var(--edge);border-radius:5px;box-shadow:0 18px 36px -14px var(--shadow);display:flex;flex-direction:column}
.menu button{width:100%;border-bottom:1px solid var(--edge);border-radius:0;padding:8px 12px 8px 10px}
.menu button:last-child{border-bottom:0}
.menu .none{padding:12px;color:var(--mute);font-size:12px}

.card{position:fixed;top:16px;right:16px;width:min(318px,calc(100vw - 32px));background:var(--bg);border:1px solid var(--edge);border-radius:8px;box-shadow:0 26px 50px -18px var(--shadow);padding:16px;display:flex;flex-direction:column;gap:14px;animation:drop .45s cubic-bezier(.2,.9,.2,1) both}
.top{display:flex;align-items:center;gap:8px;font:600 10px/1 var(--f-display);font-stretch:138%;letter-spacing:.2em;text-transform:uppercase;color:var(--salmon)}
.say{margin:0;font-size:14px;line-height:1.4}
.note{margin:0;font-size:12.5px;line-height:1.45;color:var(--mute)}
.acct{display:flex;gap:11px;align-items:center}
.acct .plate{width:34px;height:34px;font-size:15px}
.acct .who b{font-size:15px;max-width:230px}.acct .who i{font-size:12px;max-width:230px}
.spec{margin:0;font:400 10.5px/1.4 var(--f-mono);color:var(--mute)}
.acts{display:flex;gap:8px}
.name{display:flex;flex-direction:column;gap:5px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mute)}
.name input{all:unset;box-sizing:border-box;height:36px;padding:0 10px;border:1px solid var(--edge);border-radius:4px;background:var(--raise);color:var(--ink);font:500 14px/1 var(--f-body);text-transform:none;letter-spacing:normal}
.name input:focus{border-color:var(--salmon)}
.live{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:12px;border-top:1px solid var(--edge)}
.live .code{font-size:22px}
.btn{height:36px;padding:0 14px;border-radius:4px;border:1px solid var(--edge);background:none;font:600 13px/1 var(--f-body)}
.btn:hover{border-color:var(--ink)}
.btn.primary{flex:1;background:var(--salmon);border-color:var(--salmon);color:var(--salmon-ink)}
.btn.primary:hover{filter:brightness(1.07)}
.link{background:none;border:0;padding:0;color:var(--mute);font-size:12px;text-decoration:underline;text-underline-offset:3px;align-self:flex-start}
.link:hover{color:var(--ink)}

.snip{position:fixed;inset:0;background:var(--dim);cursor:crosshair;touch-action:none;user-select:none;-webkit-user-select:none}
.snip.dragging{background:transparent}
.tip{display:flex;align-items:center;flex-wrap:wrap;justify-content:center;row-gap:6px;position:absolute;left:50%;top:16px;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 24px);background:var(--bg);border:1px solid var(--edge);border-radius:5px;padding:9px 14px;font:600 13px/1.3 var(--f-body);pointer-events:none}
.tip .cancel{pointer-events:auto;cursor:pointer;margin-left:14px;background:none;border:1px solid var(--edge);border-radius:4px;padding:5px 9px;color:var(--mute);font:500 12px/1 var(--f-body)}
.tip .cancel:hover{color:var(--ink);border-color:var(--ink)}
.snip:focus{outline:none}
.snip{animation:dimin .22s ease-out both}
.tip{animation:tipin .35s cubic-bezier(.2,.9,.2,1) both}
@keyframes dimin{from{opacity:0}}
@keyframes tipin{from{opacity:0;transform:translate(-50%,-10px)}}
.sel{position:absolute;box-shadow:0 0 0 100vmax var(--dim);border:1px solid rgba(222,138,80,.55)}
.sel i{position:absolute;width:15px;height:15px;border:2px solid var(--salmon)}
.sel i:nth-child(1){top:-2px;left:-2px;border-right:0;border-bottom:0}
.sel i:nth-child(2){top:-2px;right:-2px;border-left:0;border-bottom:0}
.sel i:nth-child(3){bottom:-2px;left:-2px;border-right:0;border-top:0}
.sel i:nth-child(4){bottom:-2px;right:-2px;border-left:0;border-top:0}
.sel em{position:absolute;right:0;top:calc(100% + 7px);font:500 10px/1 var(--f-mono);font-style:normal;white-space:nowrap}
@keyframes in{from{opacity:0;transform:translateX(-8px)}}
@keyframes drop{from{opacity:0;transform:translateY(-12px)}}
.gate{position:fixed;inset:0;z-index:10;background:rgba(7,10,22,.55);display:grid;place-items:center;animation:dimin .2s ease-out both}
.gatebox{width:min(392px,calc(100vw - 24px));height:min(440px,calc(100vh - 24px));border:1px solid var(--edge);border-radius:10px;overflow:hidden;background:var(--bg);box-shadow:0 40px 80px -20px rgba(0,0,0,.6);animation:drop .35s cubic-bezier(.2,.9,.2,1) both}
.gatebox iframe{display:block;width:100%;height:100%;border:0;background:var(--bg)}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
`;
  let layer = null;
  function ui() {
    if (layer && layer.isConnected) return layer;
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    layer = E('div', 'lk');
    shadow.append(style, layer);
    document.documentElement.appendChild(host);
    hostEl = host;
    loadFonts();
    return layer;
  }
  let fontsAsked = false;
  function loadFonts() {
    if (fontsAsked) return;
    fontsAsked = true;
    const add = (family, file, desc) => {
      try {
        const f = new FontFace(family, 'url(' + chrome.runtime.getURL('fonts/' + file) + ') format("woff2")', desc);
        f.load().then(x => document.fonts.add(x), () => {});
      } catch (e) { /* system fonts stand in */ }
    };
    add('Wardkey Anybody', 'anybody.woff2', { weight: '100 900', stretch: '50% 150%' });
    add('Wardkey Onest', 'onest.woff2', { weight: '100 900' });
    add('Wardkey Mono', 'martian-mono.woff2', { weight: '100 800' });
  }

  // ---------- 1. the tab beside a code field ----------
  const isVisible = el => {
    if (!el.isConnected || el.disabled || el.readOnly) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 14 || r.height < 10) return false;
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const describe = inp => ({
    type: inp.type, autocomplete: inp.getAttribute('autocomplete'), name: inp.name, id: inp.id,
    placeholder: inp.placeholder, ariaLabel: inp.getAttribute('aria-label'),
    labelText: inp.labels && inp.labels[0] ? inp.labels[0].textContent.slice(0, 120) : '',
    maxLength: inp.maxLength, inputMode: inp.getAttribute('inputmode'), pattern: inp.getAttribute('pattern'),
  });
  // Six one-character boxes in a row are a code field split into digits.
  function splitGroup(inp) {
    let node = inp.parentElement;
    for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
      const boxes = [...node.querySelectorAll('input')].filter(x => x.maxLength === 1 && isVisible(x));
      if (boxes.length >= 6 && boxes.length <= 8) return boxes;
      if (boxes.length > 8) return null;
    }
    return null;
  }
  function findField() {
    const inputs = [...document.querySelectorAll('input')].slice(0, 400);
    const found = [];
    for (const inp of inputs) {
      if (!isVisible(inp)) continue;
      if (inp.maxLength === 1) {
        const group = splitGroup(inp);
        if (group && group[0] === inp) found.push({ anchor: inp, group });
      } else if (M.scoreField(describe(inp)) >= 2) found.push({ anchor: inp, group: null });
    }
    if (!found.length) return null;
    const active = document.activeElement;
    return found.find(f => f.anchor === active || (f.group && f.group.includes(active))) || found[0];
  }

  let chip = null;            // { el, anchor, group, period, step }
  let stale = false;
  const filled = new WeakSet();

  function hideChip() { if (chip) { chip.el.remove(); chip = null; } }
  function fieldRect(c) {
    const a = c.anchor.getBoundingClientRect();
    if (!c.group) return a;
    const b = c.group[c.group.length - 1].getBoundingClientRect();
    return { left: a.left, top: Math.min(a.top, b.top), right: b.right, bottom: Math.max(a.bottom, b.bottom), height: Math.max(a.height, b.height) };
  }
  function placeChip() {
    if (!chip) return;
    if (!isVisible(chip.anchor)) { hideChip(); return; }
    const r = fieldRect(chip);
    chip.el.style.minWidth = '';
    let w = chip.el.offsetWidth;
    let below = r.right + 14 + w > innerWidth - 8;
    if (below) {
      chip.el.style.minWidth = Math.round(Math.min(r.right - r.left, innerWidth - 16)) + 'px';
      w = chip.el.offsetWidth;
    }
    const h = chip.el.offsetHeight;
    let x = below ? Math.max(8, Math.min(r.left, innerWidth - w - 8)) : r.right + 14;
    let y = below ? r.bottom + 10 : r.top + (r.height - h) / 2;
    chip.el.classList.toggle('below', below);
    chip.el.style.left = Math.round(x) + 'px';
    chip.el.style.top = Math.round(y) + 'px';
  }

  function setNative(inp, value) {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    d.set.call(inp, value);
    inp.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: value, inputType: 'insertText' }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // While the confirmation window is open the tab says so and the page is left alone.
  let awaiting = null, awaitTimer = 0, acceptWait = null;
  // Clicking the waiting tab brings the confirmation window back if it slipped behind.
  function wait(c, text, again) {
    awaiting = { c };
    clearTimeout(awaitTimer);
    awaitTimer = setTimeout(endWait, 125000);
    c.el.textContent = '';
    const b = E('button');
    b.type = 'button';
    b.append(keyIcon(), E('span', 'plain', text));
    if (again) {
      b.append(E('span', 'go', 'Show'));
      b.addEventListener('click', real(async () => { const r = await send(again); if (!r.pending && awaiting && awaiting.c === c) endWait(); }));
    }
    c.el.appendChild(b);
    placeChip();
  }
  function endWait() { awaiting = null; clearTimeout(awaitTimer); stale = true; schedule(); }

  // Writes the code into the field, then shows a short "Filled" tab.
  function applyFill(c, r) {
    if (!c.anchor.isConnected) { const f = findField(); if (!f) return endWait(); c = { anchor: f.anchor, group: f.group }; }
    awaiting = null; clearTimeout(awaitTimer);
    try { c.anchor.focus({ preventScroll: true }); } catch (e) { /* fine */ }
    if (c.group) {
      [...r.code].forEach((d, i) => { if (c.group[i]) { try { c.group[i].focus({ preventScroll: true }); } catch (e) {} setNative(c.group[i], d); } });
    } else setNative(c.anchor, r.code);
    filled.add(c.anchor);
    hideChip();
    const el = E('div', 'chip');
    const b = E('button');
    b.type = 'button';
    b.append(keyIcon(), E('span', 'done', 'Filled by Wardkey'));
    el.appendChild(b);
    ui().appendChild(el);
    chip = { el, anchor: c.anchor, group: c.group, period: 30, step: 0, live: false };
    placeChip();
    const mine = chip;
    setTimeout(() => { if (chip === mine) hideChip(); }, 2400);
  }
  async function fill(id, link, show) {
    if (!chip) return;
    const c = chip;
    const msg = { type: 'fill', id, link };
    const r = await send(msg);
    if (r.pending) return wait(c, 'Confirm it is you', msg);
    if (r.error || !r.code) { stale = true; refresh(); return; }
    applyFill(c, r);
  }

  // Answers pushed by the worker after the confirmation window.
  function onGate(m) {
    const r = m.result || {};
    if (m.action === 'fill') {
      let c = awaiting && awaiting.c;
      if (!c) { const f = findField(); c = f ? { anchor: f.anchor, group: f.group } : null; }
      if (r.code && c) return applyFill(c, r);
      return endWait();
    }
    if (m.action === 'accept') {
      const w = acceptWait; acceptWait = null;
      if (w) finishAccept(w.found, w.viaSnip, r);
      return;
    }
    endWait();
  }

  async function openMenu() {
    if (!chip) return;
    const old = chip.el.querySelector('.menu');
    if (old) { old.remove(); return; }
    const c = chip, r = await send({ type: 'choices' });
    if (chip !== c) return;
    const menu = E('div', 'menu');
    const list = (r.accounts || []);
    if (!list.length) menu.appendChild(E('div', 'none', r.locked ? 'Wardkey is locked.' : 'No accounts yet.'));
    // Accounts for this site come first.
    const mine = new Set(c.matchIds || []);
    list.sort((a, b) => mine.has(b.id) - mine.has(a.id));
    for (const a of list) {
      const b = E('button');
      b.type = 'button';
      b.append(plate(a.issuer), who(a.issuer, a.label));
      b.addEventListener('click', real(() => fill(a.id, !mine.has(a.id), a)));
      menu.appendChild(b);
    }
    c.el.appendChild(menu);
  }

  function drawChip(f, r) {
    hideChip();
    if (!r || r.error || !r.exists) return;
    if (!r.locked && !r.matches.length && !r.others) return;
    const el = E('div', 'chip');
    const main = E('button');
    main.type = 'button';
    let period = 30;
    if (r.locked && !r.matches.length && !r.others) {
      main.append(keyIcon(), E('span', 'plain', 'Wardkey is locked. Click to unlock and fill.'));
      main.addEventListener('click', real(async () => {
        const c = chip;
        const o = await send({ type: 'unlock-request' });
        if (o.pending && c) wait(c, 'Confirm it is you', { type: 'unlock-request' });
        else main.lastChild.textContent = 'Click the Wardkey icon in the toolbar to unlock.';
      }));
      el.appendChild(main);
    } else if (r.matches.length > 1) {
      // Several accounts for this site: list them by name so the right one is picked.
      main.append(keyIcon(), E('span', 'plain', 'Choose from ' + r.matches.length + ' accounts'));
      main.addEventListener('click', real(openMenu));
      el.appendChild(main);
    } else if (r.matches.length) {
      const a = r.matches[0];
      period = a.period || 30;
      const hidden = !a.code;
      main.setAttribute('aria-label', 'Fill the ' + a.issuer + ' code with Wardkey' + (hidden ? '. Asks you to confirm first.' : ''));
      main.append(plate(a.issuer), who(a.issuer, a.label), hidden ? maskEl(a.digits) : codeEl(a.code));
      if (!hidden) main.append(dial(24, period));
      main.append(E('span', 'go', 'Fill'));
      main.addEventListener('click', real(() => fill(a.id, false, a)));
      el.appendChild(main);
      if (r.matches.length > 1 || r.others > 0) {
        const more = E('button', 'more', 'Other');
        more.type = 'button';
        more.addEventListener('click', real(openMenu));
        el.appendChild(more);
      }
    } else {
      main.append(keyIcon(), E('span', 'plain', 'Choose an account to fill'));
      main.addEventListener('click', real(openMenu));
      el.appendChild(main);
    }
    ui().appendChild(el);
    chip = { el, anchor: f.anchor, group: f.group, period, step: Math.floor(Date.now() / 1000 / period), live: !r.locked && r.matches.length === 1 && !!r.matches[0].code,
      matchIds: r.matches.map(a => a.id) };
    placeChip();
    if (r.matches.length > 1) openMenu();
  }

  let refreshing = false;
  async function refresh() {
    if (dead || refreshing || awaiting) return;
    refreshing = true;
    try {
      const f = findField();
      if (!f) hideChip();
      else if (filled.has(f.anchor) && f.anchor.value) { /* we already filled it */ }
      else if (chip && chip.anchor === f.anchor && !stale) placeChip();
      else { stale = false; drawChip(f, await send({ type: 'match' })); }
      maybeScan();
    } finally { refreshing = false; }
  }
  let timer = 0;
  const schedule = () => { if (dead) return; clearTimeout(timer); timer = setTimeout(refresh, 350); };

  // New code every period: redraw the tab when the step turns over.
  tickTimer = setInterval(() => {
    if (!chip || !chip.live) return;
    const step = Math.floor(Date.now() / 1000 / chip.period);
    if (step !== chip.step && !chip.el.querySelector('.menu')) { stale = true; refresh(); }
  }, 1000);

  // ---------- 2. noticing a setup QR code ----------
  const looked = new WeakMap();
  let scans = 0, lastScan = 0, scanning = false, offered = false, dismissed = false, noVault = false;

  function qrCandidates() {
    const out = [];
    for (const el of [...document.querySelectorAll('img,canvas,svg')].slice(0, 500)) {
      if (el.ownerSVGElement) continue;
      const r = el.getBoundingClientRect();
      if (!M.isQrCandidate(r.width, r.height)) continue;
      if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) continue;
      if ((looked.get(el) || 0) >= 2) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
      out.push({ el, rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
      if (out.length >= 6) break;
    }
    return out;
  }
  async function maybeScan() {
    if (offered || dismissed || scanning || snipping || noVault || scans >= 8) return;
    if (document.visibilityState !== 'visible' || Date.now() - lastScan < 1500) return;
    const link = document.querySelector('a[href^="otpauth:"]');
    const cands = link ? [] : qrCandidates();
    if (!link && !cands.length) return;
    // Only pages that talk about authenticator setup are ever looked at.
    if (!link && !M.mentionsSetup(document.title + ' ' + (document.body ? document.body.innerText.slice(0, 40000) : ''))) return;
    scanning = true; scans++; lastScan = Date.now();
    cands.forEach(c => looked.set(c.el, (looked.get(c.el) || 0) + 1));
    const r = link ? await send({ type: 'found', uri: link.href })
      : await send({ type: 'scan', rects: cands.map(c => c.rect), vw: innerWidth });
    scanning = false;
    if (r && r.error === 'no-vault') {
      // Wardkey is not set up yet: no screenshot was taken, so this look does not count.
      // Wait until the user comes back to the page (for example from the popup) before trying again.
      scans--; noVault = true;
      cands.forEach(c => looked.set(c.el, (looked.get(c.el) || 1) - 1));
      return;
    }
    // A QR that was still being drawn gets one more look shortly.
    if (r && r.error === 'no-qr') setTimeout(schedule, 2000);
    if (r && r.token && !r.duplicate && !offered && !dismissed) { offered = true; offerCard(r); }
  }

  let card = null, cardTimer = 0;
  function showCard(kids, hideAfter) {
    clearTimeout(cardTimer);
    if (card) card.remove();
    card = E('div', 'card');
    card.setAttribute('role', 'status');
    kids.forEach(k => k && card.appendChild(k));
    ui().appendChild(card);
    if (hideAfter) cardTimer = setTimeout(closeCard, hideAfter);
    return card;
  }
  function closeCard() { clearTimeout(cardTimer); if (card) { card.remove(); card = null; } }
  function topLine(text) { const t = E('div', 'top'); t.append(keyIcon(), document.createTextNode(text)); return t; }
  function acctLine(a) { const d = E('div', 'acct'); d.append(plate(a.issuer), who(a.issuer, a.label)); return d; }
  // Only a real click by the user counts; a page script cannot press Wardkey's buttons.
  // A page that has made Wardkey's layer see-through or invisible could be steering the click.
  const tampered = () => !hostEl || [hostEl, document.documentElement, document.body].some(el => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    return Number(cs.opacity) < 0.9 || cs.visibility === 'hidden' || (el === hostEl && (cs.filter !== 'none' || cs.clipPath !== 'none'));
  });
  const real = fn => e => { if (e && e.isTrusted === false) return; if (tampered()) return; fn(e); };
  function button(text, cls, fn) { const b = E('button', cls, text); b.type = 'button'; b.addEventListener('click', real(fn)); return b; }
  function toast(text) { showCard([topLine('Wardkey'), E('p', 'say', text)], 5200); }

  function addedCard(a, viaSnip) {
    const live = E('div', 'live');
    live.append(codeEl(a.code), dial(26, a.period));
    showCard([
      topLine(viaSnip ? 'Added from screen' : 'Added to your vault'), acctLine(a), live,
      button('Undo, remove this account', 'link', async () => { await send({ type: 'undo', id: a.id }); toast(a.issuer + ' was removed.'); stale = true; schedule(); }),
    ], 9000);
    stale = true;
    schedule(); // the site's "enter a code to confirm" field can get its tab now
  }
  function finishAccept(found, viaSnip, r) {
    if (r.ok) return addedCard(r.account, viaSnip);
    if (r.error === 'duplicate') return toast(found.issuer + ' is already in your vault.');
    toast('That setup code has expired. Scan it again.');
  }
  async function accept(found, viaSnip, name) {
    const r = await send({ type: 'accept', token: found.token, name: name || '' });
    if (r.pending) {
      acceptWait = { found, viaSnip };
      return showCard([topLine('Wardkey'), E('p', 'say', 'Enter your PIN to add ' + (name || found.issuer) + '.'),
        button('Show the PIN prompt', 'btn', () => accept(found, viaSnip, name))]);
    }
    finishAccept(found, viaSnip, r);
  }
  // The name can be changed before adding, so two accounts on one site are easy to tell apart.
  function nameField(found) {
    const l = E('label', 'name');
    l.append(E('span', '', 'Name'));
    const i = E('input');
    i.type = 'text'; i.maxLength = 80; i.value = found.issuer || ''; i.spellcheck = false; i.autocomplete = 'off';
    // Keep the page's own keyboard shortcuts from reacting while the name is typed.
    ['keydown', 'keyup', 'keypress'].forEach(t => i.addEventListener(t, e => e.stopPropagation()));
    l.appendChild(i);
    return { el: l, value: () => i.value.trim() };
  }
  function offerCard(found, viaSnip) {
    const n = nameField(found);
    const acts = E('div', 'acts');
    acts.append(
      button('Add account', 'btn primary', () => accept(found, !!viaSnip, n.value())),
      button('Not now', 'btn', () => { dismissed = true; closeCard(); }));
    showCard([
      topLine('Wardkey'),
      E('p', 'say', viaSnip ? 'Add this account to Wardkey?' : 'This page is offering an authenticator setup code.'),
      acctLine(found), n.el, acts,
    ]);
  }

  // ---------- 3. snip ----------
  let snipping = false, cancelSnip = null;
  function startSnip() {
    // Pressing the shortcut again while snipping cancels it.
    if (snipping) { if (cancelSnip) cancelSnip(); return; }
    snipping = true;
    hideChip(); closeCard();
    const o = E('div', 'snip');
    const tip = E('div', 'tip');
    // The tip carries a real Cancel button, so there is always a way out even if a
    // page swallows the Esc key or the keyboard focus is somewhere else.
    const setTip = text => {
      tip.textContent = text;
      const c = E('button', 'cancel', 'Cancel (Esc)');
      c.type = 'button';
      c.addEventListener('pointerdown', e => e.stopPropagation());
      c.addEventListener('click', e => { e.stopPropagation(); if (e.isTrusted) end(); });
      tip.appendChild(c);
    };
    setTip('Drag a box around the QR code');
    o.tabIndex = -1;
    const sel = E('div', 'sel');
    const dim = E('em');
    sel.append(E('i'), E('i'), E('i'), E('i'), dim);
    sel.hidden = true; sel.style.display = 'none';
    o.append(tip, sel);
    ui().appendChild(o);

    let sx = 0, sy = 0, drag = false, busy = false, box = null;
    const show = on => { sel.style.display = on ? 'block' : 'none'; o.classList.toggle('dragging', on); };
    const place = (x, y, w, h) => {
      sel.style.left = x + 'px'; sel.style.top = y + 'px'; sel.style.width = w + 'px'; sel.style.height = h + 'px';
      dim.textContent = Math.round(w) + ' × ' + Math.round(h);
      box = { x, y, w, h };
    };
    const end = () => {
      if (!snipping) return;
      snipping = false;
      cancelSnip = null;
      o.remove();
      ['keydown', 'keyup'].forEach(t => { window.removeEventListener(t, onKey, true); document.removeEventListener(t, onKey, true); });
      schedule();
    };
    const onKey = e => {
      if (e.key !== 'Escape' && e.key !== 'Esc' && e.keyCode !== 27) return;
      e.preventDefault(); e.stopImmediatePropagation();
      end();
    };
    // Listen on both window and document, for key down and key up: some pages stop one of them.
    ['keydown', 'keyup'].forEach(t => { window.addEventListener(t, onKey, true); document.addEventListener(t, onKey, true); });
    cancelSnip = end;
    // Bring the keyboard to the page: after the shortcut or the popup it may be elsewhere.
    try { window.focus(); o.focus({ preventScroll: true }); } catch (e) { /* fine */ }
    o.addEventListener('contextmenu', e => { e.preventDefault(); end(); });

    o.addEventListener('pointerdown', e => {
      if (busy || e.button > 0) return;
      sx = e.clientX; sy = e.clientY; drag = true;
      try { o.setPointerCapture(e.pointerId); } catch (_) { /* fine */ }
      show(true); place(sx, sy, 0, 0);
      e.preventDefault();
    });
    o.addEventListener('pointermove', e => {
      if (!drag) return;
      const x = Math.max(0, Math.min(innerWidth, e.clientX)), y = Math.max(0, Math.min(innerHeight, e.clientY));
      place(Math.min(sx, x), Math.min(sy, y), Math.abs(x - sx), Math.abs(y - sy));
    });
    const up = async () => {
      if (!drag) return;
      drag = false;
      if (!box || box.w < 24 || box.h < 24) { show(false); return; }
      busy = true;
      // Take our own overlay out of the picture before the screenshot.
      o.style.display = 'none';
      await new Promise(r => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)));
        setTimeout(r, 400); // in case the tab is not painting
      });
      const r = await send({ type: 'scan', rects: [box], vw: innerWidth });
      if (r.token) {
        end();
        if (r.duplicate) toast(r.issuer + ' is already in your vault.');
        else offerCard(r, true);
        return;
      }
      if (r.error === 'no-vault') { end(); toast('Set up Wardkey first: click its icon in the toolbar.'); return; }
      busy = false;
      o.style.display = '';
      show(false);
      setTip({
        'no-qr': 'No QR code inside that box. Drag again.',
        'no-otp': 'That QR code is not an authenticator setup code.',
        'hotp-unsupported': 'Counter-based codes are not supported yet.',
        'no-capture': 'Chrome would not let Wardkey read this page.',
      }[r.error] || 'Could not read that. Drag again.');
      try { o.focus({ preventScroll: true }); } catch (e) { /* fine */ }
    };
    o.addEventListener('pointerup', up);
    o.addEventListener('pointercancel', up);
  }

  // ---------- 4. the confirmation panel ----------
  // The PIN / Touch ID prompt is Wardkey's own page in a frame. The page cannot read or script
  // it (different origin), and keys typed into it never reach the page.
  let gatePanel = null;
  function openGate(nonce) {
    closeGate();
    const wrap = E('div', 'gate');
    const box = E('div', 'gatebox');
    const f = document.createElement('iframe');
    f.src = chrome.runtime.getURL('popup/verify.html') + '?n=' + encodeURIComponent(nonce);
    f.title = 'Wardkey: confirm it is you';
    f.setAttribute('allow', 'publickey-credentials-get *; publickey-credentials-create *');
    box.appendChild(f);
    wrap.appendChild(box);
    ui().appendChild(wrap);
    gatePanel = { nonce, wrap, frame: f };
    f.addEventListener('load', () => { try { f.focus(); } catch (e) { /* fine */ } });
  }
  function closeGate(nonce) {
    if (!gatePanel || (nonce && gatePanel.nonce !== nonce)) return;
    gatePanel.wrap.remove();
    gatePanel = null;
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || dead) return;
    if (msg.type === 'gate-open') { if (typeof msg.nonce === 'string') { openGate(msg.nonce); reply({ ok: true }); } else reply({ ok: false }); }
    else if (msg.type === 'gate-focus') { const ok = !!gatePanel && gatePanel.nonce === msg.nonce; if (ok) gatePanel.frame.focus(); reply({ ok }); }
    else if (msg.type === 'gate-close') closeGate(msg.nonce);
    else if (msg.type === 'snip') { startSnip(); reply({ ok: true }); }
    else if (msg.type === 'gate-result') onGate(msg);
    else if (msg.type === 'gate-cancelled') {
      const w = acceptWait; acceptWait = null;
      if (w) offerCard(w.found, w.viaSnip);
      endWait();
    }
  });

  // ---------- keep up with the page ----------
  let raf = 0;
  const follow = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; placeChip(); }); };
  window.addEventListener('scroll', () => { follow(); schedule(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { follow(); schedule(); }, { passive: true });
  document.addEventListener('focusin', schedule, true);
  // Coming back from the popup (for example after unlocking) should update the tab.
  window.addEventListener('focus', () => { stale = true; noVault = false; schedule(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { stale = true; noVault = false; schedule(); } });
  document.addEventListener('pointerdown', e => {
    if (chip && e.target !== hostEl) { const m = chip.el.querySelector('.menu'); if (m) m.remove(); }
  }, true);
  watcher = new MutationObserver(schedule);
  watcher.observe(document.documentElement, { childList: true, subtree: true });
  schedule();
})();
