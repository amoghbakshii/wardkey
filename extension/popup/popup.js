// The popup. It holds no secrets: it asks the service worker for finished codes.
(() => {
  const app = document.getElementById('app');
  const api = msg => new Promise(resolve => {
    try { chrome.runtime.sendMessage(msg, r => { void chrome.runtime.lastError; resolve(r || { error: 'no-reply' }); }); }
    catch (e) { resolve({ error: 'gone' }); }
  });
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, r) => (r || app).querySelector(s);
  const { pin, bio, sensorName } = WK;
  const sensor = sensorName();
  const KEY = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7.5" cy="12" r="4.6" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12.1 12H22M17.4 12v3.6M20.6 12v2.6" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>';
  const MARK = '<div class="mark">' + KEY + 'Wardkey</div>';
  const FACTS = '<p class="fine">Your secrets are encrypted on this device with your master password. Wardkey reads a page only during authenticator setup or when you snip, and no data leaves your browser.</p>';
  const ERRORS = {
    'bad-secret': 'That key has characters a setup key cannot contain. Check it against the site.',
    'short-secret': 'That key is too short to be a setup key.',
    'duplicate': 'This account is already in your vault.',
    'hotp-unsupported': 'Counter-based codes are not supported yet.',
    'not-otpauth': 'That link is not an authenticator setup link.',
    'bad-algorithm': 'That setup link uses a method Wardkey does not support.',
    'bad-digits': 'That setup link asks for a code length Wardkey does not support.',
    'bad-period': 'That setup link uses a timing Wardkey does not support.',
    'blocked-page': 'Chrome does not let extensions work on this page. Try it on the site itself.',
    'no-tab': 'Open the page with the QR code first.',
    'weak-password': 'That password is too easy to guess. Use a longer, unusual phrase.',
  };

  let accounts = [], autolock = 5, steps = '';
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const KEYHOLE = '<svg class="keyhole" viewBox="0 0 54 54" aria-hidden="true"><circle cx="27" cy="27" r="25" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="27" cy="22" r="5.5" fill="currentColor"/><path d="M24 25h6l2.4 13h-10.8z" fill="currentColor"/></svg>';

  // Replays the entrance of whatever view was just drawn.
  function enter() { app.classList.remove('enter'); void app.offsetWidth; app.classList.add('enter'); }
  function shake(el) { if (!el) return; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
  // The latch moment between locked and open: the keyhole turns over the popup,
  // the next view is drawn underneath, then the cover fades away.
  async function latch(next, closing) {
    if (still) return next();
    const cover = document.createElement('div');
    cover.className = 'latch' + (closing ? ' closing' : '');
    cover.innerHTML = KEYHOLE.replace(' class="keyhole"', '') + '<i></i><i></i>';
    document.body.appendChild(cover);
    await new Promise(r => setTimeout(r, closing ? 420 : 380));
    await next();
    cover.classList.add('out');
    setTimeout(() => cover.remove(), 420);
  }

  // Show the shortcut Chrome actually has for snipping, which differs by platform and can be changed.
  let SHORT = /Mac/i.test(navigator.platform) ? '⇧⌘ 2' : 'Alt ⇧ Q';
  const loadShortcut = () => new Promise(resolve => {
    try {
      chrome.commands.getAll(list => {
        const c = (list || []).find(x => x.name === 'snip');
        if (c) SHORT = c.shortcut ? c.shortcut.replace(/\+/g, ' ') : 'no shortcut set';
        resolve();
      });
    } catch (e) { resolve(); }
  });

  function dial(size, period, big) {
    let t = '';
    if (big) for (let i = 0; i < 30; i++) t += '<line x1="50" y1="5" x2="50" y2="' + (i % 5 ? 10 : 15) + '" transform="rotate(' + i * 12 + ' 50 50)" class="tk' + (i % 5 ? '' : ' maj') + '"/>';
    return '<svg class="dial' + (big ? ' big' : '') + '" width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" class="rim"/>' + t +
      '<g data-hand="' + period + '"><line x1="50" y1="' + (big ? 60 : 50) + '" x2="50" y2="' + (big ? 20 : 12) + '" class="hand" fill="none"/></g><circle cx="50" cy="50" r="' + (big ? 3.5 : 9) + '" class="hub"/></svg>';
  }
  function paintCode(el, code) {
    if (el.dataset.v === code) return;
    const first = !el.dataset.v;
    el.dataset.v = code;
    el.setAttribute('aria-label', 'Code ' + code);
    const half = Math.floor(code.length / 2);
    el.innerHTML = [...code].map((d, i) => '<b style="--i:' + i + '"' + (i === half ? ' class="gap"' : '') + '>' + d + '</b>').join('');
    if (!first) { el.classList.remove('roll'); void el.offsetWidth; el.classList.add('roll'); }
  }
  const stepKey = () => accounts.map(a => Math.floor(Date.now() / 1000 / (a.period || 30))).join(',') + '|' + Math.floor(Date.now() / 30000);

  // Opens the confirmation window. A toolbar popup closes by itself once the window takes focus,
  // so on success the popup closes too; on failure the caller shows why.
  async function openWindow(kind) {
    const r = await api({ type: 'request-verify', kind });
    if (r.pending) { setTimeout(() => window.close(), 150); return { ok: true }; }
    return { ok: false, text: r.error === 'no-window' ? 'Chrome would not open the window. Try again.' : 'Wardkey could not open its window (' + (r.error || 'no answer') + '). Reload it at chrome://extensions.' };
  }

  async function sensorUnlock(signal) {
    const info = await api({ type: 'bio-info' });
    if (info.error) return { error: 'failed' };
    const k = await bio.unlock(info, signal);
    if (!k.ok) return k;
    const r = await api({ type: 'unlock-bio', wrapKey: k.wrapKey });
    return r.ok ? r : { error: 'failed' };
  }
  // Sets the sensor up in the popup itself. The old passkey is reused when it exists.
  async function sensorEnroll() {
    const old = await api({ type: 'bio-cred' });
    let r = await bio.enroll(old.error ? null : old);
    if (r.error === 'exists') r = await bio.reuse(old);
    if (!r.ok) return r;
    const s = await api({ type: 'bio-enroll', id: r.id, salt: r.salt, wrapKey: r.wrapKey });
    return s.ok ? s : { error: 'failed' };
  }
  const enrollText = e => e === 'cancelled' ? 'Cancelled.' : e === 'unsupported' ? 'This computer cannot unlock Wardkey with ' + sensor + '. Your PIN keeps working.' : sensor + ' could not be set up. Your PIN keeps working.';

  // ---------- views ----------
  function viewSetup() {
    app.innerHTML = '<form class="pane" id="f">' + MARK +
      '<span class="stepcap">Step 1 of 2</span><h1>Set a master password</h1><p>It encrypts your secrets and is the backup for your PIN. There is no reset: if you forget it, the vault cannot be opened.</p>' +
      '<label>Master password<input class="field" id="pw" type="password" autocomplete="new-password" minlength="10" required></label>' +
      '<label>Type it again<input class="field" id="pw2" type="password" autocomplete="new-password" required></label>' +
      '<p id="msg" hidden></p><button class="btn primary" type="submit">Continue</button>' + FACTS + '</form>';
    enter(); $('#pw').focus();
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      const pw = $('#pw').value, msg = $('#msg');
      const fail = t => { msg.hidden = false; msg.className = 'err'; msg.textContent = t; shake($('#f')); };
      if (pw.length < 10) return fail('Use at least 10 characters.');
      if (pw !== $('#pw2').value) return fail('The two passwords are not the same.');
      const b = $('button[type=submit]');
      b.disabled = true; b.classList.add('working'); b.textContent = 'Sealing your vault';
      const r = await api({ type: 'create', password: pw });
      if (r.error) { b.disabled = false; b.classList.remove('working'); b.textContent = 'Continue'; return fail(r.error === 'weak-password' ? ERRORS['weak-password'] : 'The vault could not be created. Close this and try again.'); }
      viewSetPin({ step: 'Step 2 of 2', first: true });
    });
  }

  // Locked: the PIN when there is one, the master password otherwise (or when asked for).
  async function viewLocked(note) {
    const s = await api({ type: 'status' });
    if (s.pin) viewPinLock(s, note);
    else viewPasswordLock(note || (s.pinSaved ? 'Chrome was restarted. Enter your master password once, and your PIN works after that.' : ''), false, s);
  }

  function viewPinLock(s, note) {
    app.innerHTML = '<div class="pane lockpane">' + KEYHOLE + '<h1>Enter PIN</h1><p id="msg">' + esc(note || (s.bio ? 'Six digits, or ' + sensor + '.' : 'Six digits.')) + '</p><div id="pin"></div>' +
      '<div class="altrow">' + (s.bio ? '<button class="textbtn" type="button" id="usebio">Use ' + esc(sensor) + '</button>' : '<span></span>') +
      '<button class="textbtn" type="button" id="usepw">Use master password</button></div></div>';
    enter();
    const msg = $('#msg');
    const field = pin($('#pin'), { onComplete: async v => {
      field.busy(true);
      const r = await api({ type: 'unlock-pin', pin: v });
      if (r.ok) { field.right(); return latch(viewList); }
      field.busy(false);
      if (r.error === 'pin-locked') return viewPasswordLock('Too many wrong PINs. Use your master password, then set a new PIN.', false);
      field.wrong();
      msg.className = 'err';
      msg.textContent = r.left === 1 ? 'Wrong PIN. One try left before it is wiped.' : 'Wrong PIN. ' + (r.left || 0) + ' tries left.';
    } });
    field.focus();
    $('#usepw').addEventListener('click', () => viewPasswordLock('', true));
    const b = $('#usebio');
    let waiting = null;
    if (b) b.addEventListener('click', async () => {
      // Touch ID runs right here: no new window. If Chrome closes the popup while the system
      // sheet is up, nothing is lost; the PIN and the master password still work.
      if (waiting) { waiting.abort(); return; }     // "Use PIN instead"
      // No PIN box while the system prompt is up, so nothing gets half typed into it.
      msg.className = ''; msg.textContent = 'Waiting for ' + sensor + '…';
      const ctl = waiting = new AbortController();
      $('#pin').hidden = true; b.textContent = 'Use PIN instead';
      const r = await sensorUnlock(ctl.signal);
      waiting = null;
      if (r.ok) return latch(viewList);
      $('#pin').hidden = false; b.textContent = 'Use ' + sensor;
      msg.className = r.error === 'cancelled' ? '' : 'err';
      msg.textContent = r.error === 'cancelled' ? 'Cancelled. Enter your PIN.' : sensor + ' did not work. Enter your PIN.';
      field.focus();
    });
  }

  function viewPasswordLock(note, canPin, s) {
    app.innerHTML = '<form class="pane" id="f">' + KEYHOLE +
      '<h1>Master password</h1><p id="msg">' + esc(note || 'Your secrets are sealed until you enter the master password.') + '</p>' +
      '<input class="field" id="pw" type="password" aria-label="Master password" placeholder="Master password" autocomplete="current-password">' +
      '<button class="btn primary" type="submit">Unlock</button>' + (canPin ? '<button class="textbtn back" type="button" id="usepin">Use PIN instead</button>' : '') +
      (s && s.bio ? '<button class="textbtn back" type="button" id="pwbio">Use ' + esc(sensor) + '</button>' : '') + '</form>';
    enter(); $('#pw').focus();
    const back = $('#usepin');
    if (back) back.addEventListener('click', () => viewLocked());
    const sense = $('#pwbio');
    if (sense) sense.addEventListener('click', async () => { const r = await sensorUnlock(); if (r.ok) latch(viewList); });
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      const b = $('button[type=submit]');
      b.disabled = true; b.classList.add('working'); b.textContent = 'Unlocking';
      const r = await api({ type: 'unlock', password: $('#pw').value });
      if (r.error) {
        b.disabled = false; b.classList.remove('working'); b.textContent = 'Unlock';
        const m = $('#msg'); m.className = 'err'; m.textContent = 'That password does not open this vault.';
        shake($('#pw'));
        $('#pw').select();
        return;
      }
      // The PIN may have been wiped by wrong tries: offer a new one.
      if (!r.pin) return viewSetPin({ skippable: true });
      latch(viewList);
    });
  }

  // Choose a PIN, then type it again to confirm.
  function viewSetPin(opts) {
    opts = opts || {};
    let first = null;
    app.innerHTML = '<div class="pane lockpane">' + (opts.fromSettings ? '<button class="textbtn back" type="button" id="back">Back to settings</button>' : MARK) +
      (opts.step ? '<span class="stepcap">' + esc(opts.step) + '</span>' : '') +
      '<h1 id="t">Choose a PIN</h1><p id="m">Six digits. You will use it to unlock Wardkey.</p><div id="pin"></div>' +
      (opts.skippable ? '<button class="textbtn back" type="button" id="skip">Not now</button>' : '') + '</div>';
    enter();
    const t = $('#t'), m = $('#m');
    const again = text => { first = null; t.textContent = 'Choose a PIN'; m.className = ''; m.textContent = text; };
    const field = pin($('#pin'), { label: 'New 6-digit PIN', onComplete: async v => {
      if (first === null) {
        first = v; field.busy(true);
        setTimeout(() => { field.clear(); field.busy(false); t.textContent = 'Confirm your PIN'; m.className = ''; m.textContent = 'Type the same six digits again.'; }, 260);
        return;
      }
      if (v !== first) { field.wrong(); again('Those did not match. Choose your PIN again.'); m.className = 'err'; return; }
      field.busy(true);
      const r = await api({ type: 'set-pin', pin: v });
      field.busy(false);
      if (r.error === 'need-password') return viewPasswordLock('Enter your master password once to finish the security update.', false);
      if (r.error === 'reauth') { if (await reauth()) { field.clear(); again('Type your new PIN again.'); } else viewList(); return; }
      if (r.error === 'simple-pin') { field.wrong(); again('Avoid repeats and runs like 111111 or 123456.'); m.className = 'err'; return; }
      if (r.error === 'locked') { return viewLocked('Wardkey locked itself. Unlock it, then set the PIN.'); }
      if (r.error) {
        field.wrong();
        const why = r.error === 'unknown' || r.error === 'no-reply' || r.error === 'gone'
          ? 'Wardkey is out of date. Reload it at chrome://extensions, then reopen this popup.'
          : 'That PIN could not be saved (' + r.error + '). Try again.';
        again(why); m.className = 'err'; return;
      }
      field.right();
      if (opts.fromSettings) return setTimeout(viewSettings, 450);
      if (opts.first && await bio.available()) return setTimeout(viewBioOffer, 450);
      latch(viewList);
    } });
    field.focus();
    const skip = $('#skip'); if (skip) skip.addEventListener('click', () => latch(viewList));
    const back = $('#back'); if (back) back.addEventListener('click', viewSettings);
  }

  function viewBioOffer() {
    app.innerHTML = '<div class="pane">' + MARK + '<span class="stepcap">Optional</span><h1>Use ' + esc(sensor) + ' too?</h1>' +
      '<p>Confirm with your fingerprint or face instead of typing the PIN. The PIN always works as a backup.</p>' +
      '<button class="btn primary" type="button" id="on">Set up ' + esc(sensor) + '</button><button class="btn" type="button" id="no">Not now</button></div>';
    enter();
    $('#on').addEventListener('click', async () => {
      if (!(await ensureFresh())) return;
      const b = $('#on'); b.disabled = true; b.textContent = 'Waiting for ' + sensor + '…';
      const r = await sensorEnroll();
      if (r.ok) return latch(viewList);
      b.disabled = false; b.textContent = 'Set up ' + sensor;
      const m = document.createElement('p'); m.className = 'err'; m.textContent = enrollText(r.error); b.after(m);
    });
    $('#no').addEventListener('click', () => latch(viewList));
  }

  async function load() {
    const r = await api({ type: 'list' });
    if (r.locked || r.error === 'locked') { viewLocked(); return false; }
    if (r.error) return false;
    accounts = r.accounts || [];
    steps = stepKey();
    return true;
  }

  async function viewList() {
    if (!(await load())) return;
    const st = await api({ type: 'status' });
    // Finishing the move from an older version, or no PIN yet.
    const notice = st.upgrade ? '<button type="button" class="notice" id="notice">Finish the security update: enter your master password once</button>'
      : !st.pin ? '<button type="button" class="notice" id="notice">Set a PIN for quick unlocking</button>' : '';
    const rows = accounts.map(a => '<button class="row' + (a.period === 30 ? ' p30' : '') + '" type="button" data-id="' + esc(a.id) + '" data-q="' + esc((a.issuer + ' ' + a.label).toLowerCase()) + '">' +
      '<span class="plate">' + esc((a.issuer.trim()[0] || '?').toUpperCase()) + '</span><b>' + esc(a.issuer) + '</b>' +
      '<span class="right"><span class="code" data-code="' + esc(a.id) + '"></span>' + (a.period === 30 ? '' : dial(18, a.period)) + '</span>' +
      '<i>' + esc(a.label) + '</i><span class="hint">Copy</span></button>').join('');
    app.innerHTML = '<div class="head">' + MARK + '<div class="clock"><div><b id="secs"></b><span>to new codes</span></div>' + dial(46, 30, true) + '</div></div>' + notice +
      (accounts.length
        ? '<input class="find" id="find" type="search" placeholder="Find an account" aria-label="Find an account" autocomplete="off"><div class="list">' + rows + '<p class="none" id="none" hidden></p></div>'
        : '<div class="empty"><h2>No accounts yet</h2><p>Open a site\'s two-factor setup page and Wardkey offers to add it. If it does not, press <kbd>' + esc(SHORT) + '</kbd> and drag a box over the QR code.</p></div>') +
      '<div class="foot"><button type="button" id="snip">Add from screen<kbd>' + esc(SHORT) + '</kbd></button><div><button type="button" id="bykey">Add by key</button><button type="button" id="set">Settings</button></div></div>' +
      '<p class="none err" id="footmsg" hidden style="padding-top:0"></p>';
    enter(); paintCodes();
    const find = $('#find');
    if (find) find.addEventListener('input', () => {
      const q = find.value.trim().toLowerCase();
      let n = 0;
      app.querySelectorAll('.row').forEach(r => { const ok = r.dataset.q.includes(q); r.hidden = !ok; if (ok) n++; });
      const none = $('#none');
      none.hidden = n > 0;
      none.textContent = 'No account matches “' + find.value.trim() + '”.';
    });
    app.querySelectorAll('.row').forEach(r => r.addEventListener('click', async () => {
      const a = accounts.find(x => x.id === r.dataset.id), hint = $('.hint', r);
      if (!a) return;
      try { await navigator.clipboard.writeText(a.code); hint.textContent = 'Copied'; }
      catch (e) {
        hint.textContent = 'Select to copy';
        const g = getSelection(), range = document.createRange();
        range.selectNodeContents($('.code', r)); g.removeAllRanges(); g.addRange(range);
      }
      app.querySelectorAll('.row.copied').forEach(x => { if (x !== r) { x.classList.remove('copied'); $('.hint', x).textContent = 'Copy'; } });
      r.classList.add('copied');
      clearTimeout(r._t);
      r._t = setTimeout(() => { r.classList.remove('copied'); hint.textContent = 'Copy'; }, 1600);
    }));
    $('#snip').addEventListener('click', async () => {
      const r = await api({ type: 'start-snip' });
      if (r.ok) { window.close(); return; }
      const m = $('#footmsg'); m.hidden = false; m.textContent = ERRORS[r.error] || ERRORS['blocked-page'];
    });
    $('#bykey').addEventListener('click', viewAdd);
    const n = $('#notice');
    if (n) n.addEventListener('click', async () => {
      if (st.upgrade) { await api({ type: 'lock' }); return viewPasswordLock('Enter your master password once to finish the security update.', false); }
      if (await ensureFresh()) viewSetPin({ fromSettings: true });
    });
    $('#set').addEventListener('click', viewSettings);
  }
  function paintCodes() {
    app.querySelectorAll('[data-code]').forEach(el => {
      const a = accounts.find(x => x.id === el.dataset.code);
      if (a) paintCode(el, a.code);
    });
  }

  function viewAdd() {
    app.innerHTML = '<form class="pane" id="f"><button class="textbtn back" type="button" id="back">Back to accounts</button>' +
      '<h1>Add by key</h1><p>For sites that show a setup key instead of a QR code. You can also paste a whole <span style="white-space:nowrap">otpauth://</span> link into the key field.</p>' +
      '<label>Site<input class="field" id="issuer" autocomplete="off" placeholder="Fjord Bank"></label>' +
      '<label>Account (optional)<input class="field" id="label" autocomplete="off" placeholder="you@example.com"></label>' +
      '<label>Setup key<input class="field mono" id="secret" autocomplete="off" spellcheck="false" required></label>' +
      '<p id="msg" hidden></p><button class="btn primary" type="submit">Add account</button></form>';
    enter();
    $('#back').addEventListener('click', viewList);
    $('#issuer').focus();
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      const r = await api({ type: 'add', issuer: $('#issuer').value, label: $('#label').value, secret: $('#secret').value });
      if (r.locked) return viewLocked();
      if (r.error) { const m = $('#msg'); m.hidden = false; m.className = 'err'; m.textContent = ERRORS[r.error] || 'That could not be added.'; return; }
      viewList();
    });
  }

  async function viewSettings() {
    const s = await api({ type: 'status' });
    if (s.locked) return viewLocked();
    autolock = s.autolock;
    const canBio = await bio.available();
    app.innerHTML = '<div class="pane"><button class="textbtn back" type="button" id="back">Back to accounts</button><h1>Settings</h1>' +
      '<span class="cap" id="al">Auto-lock after</span><div class="opts" role="group" aria-labelledby="al">' +
      [[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 hour']].map(o => '<button type="button" data-m="' + o[0] + '" aria-pressed="' + (autolock === o[0]) + '">' + o[1] + '</button>').join('') + '</div>' +
      '<span class="cap" id="cf">Ask for PIN before filling</span><div class="opts two" role="group" aria-labelledby="cf">' +
      '<button type="button" data-c="1" aria-pressed="' + !!s.confirm + '">Every time</button><button type="button" data-c="0" aria-pressed="' + !s.confirm + '">Only when locked</button></div>' +
      (canBio ? '<span class="cap" id="bi">' + esc(sensor) + '</span><div class="opts two" role="group" aria-labelledby="bi">' +
        '<button type="button" data-b="1" aria-pressed="' + !!s.bio + '">On</button><button type="button" data-b="0" aria-pressed="' + !s.bio + '">Off</button></div>' : '') +
      '<div class="altrow"><button class="textbtn back" type="button" id="chpin">' + (s.pin ? 'Change PIN' : 'Set a PIN') + '</button><button class="textbtn back" type="button" id="chpw">Change master password</button></div>' +
      '<button class="btn primary" type="button" id="lock">Lock now</button>' +
      (accounts.length ? '<span class="cap">Accounts</span><ul class="manage">' + accounts.map(a => '<li data-li="' + esc(a.id) + '"><span>' + esc(a.issuer) + '<small>' + esc(a.label) + '</small></span><span class="acts"><button type="button" data-ed="' + esc(a.id) + '">Edit</button><button type="button" data-rm="' + esc(a.id) + '">Remove</button></span></li>').join('') + '</ul>' : '') +
      FACTS + '<button class="textbtn back" type="button" id="keys">Change the snip shortcut (' + esc(SHORT) + ')</button></div>';
    enter();
    $('#back').addEventListener('click', viewList);
    app.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', async () => {
      const r = await guarded({ type: 'settings', autolock: +b.dataset.m });
      if (r.ok) app.querySelectorAll('[data-m]').forEach(x => x.setAttribute('aria-pressed', x === b));
    }));
    app.querySelectorAll('[data-c]').forEach(b => b.addEventListener('click', async () => {
      const r = await guarded({ type: 'settings', confirm: b.dataset.c === '1' });
      if (r.ok) app.querySelectorAll('[data-c]').forEach(x => x.setAttribute('aria-pressed', x === b));
    }));
    app.querySelectorAll('[data-b]').forEach(b => b.addEventListener('click', async () => {
      const on = b.dataset.b === '1';
      if (on === !!s.bio) return;
      if (on) {
        if (!(await ensureFresh())) return;
        const t = b.textContent;
        b.textContent = 'Opening…';
        const r = await sensorEnroll();
        if (r.ok) { s.bio = true; app.querySelectorAll('[data-b]').forEach(x => x.setAttribute('aria-pressed', x === b)); b.textContent = t; return; }
        b.textContent = t;
        const m = document.createElement('p'); m.className = 'none err'; m.textContent = enrollText(r.error); b.closest('.opts').after(m);
        return;
      }
      const r = await api({ type: 'bio-remove' });
      if (r.ok) { s.bio = false; app.querySelectorAll('[data-b]').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    }));
    $('#chpin').addEventListener('click', async () => {
      if (s.upgrade) return viewPasswordLock('Enter your master password once to finish the security update.', false);
      if (await ensureFresh()) viewSetPin({ fromSettings: true });
    });
    $('#chpw').addEventListener('click', viewChangePassword);
    $('#lock').addEventListener('click', async () => { await api({ type: 'lock' }); latch(async () => viewLocked(), true); });
    app.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', async () => {
      // Removing is permanent, so it takes a second, deliberate click.
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Remove for good'; return; }
      const r = await guarded({ type: 'remove', id: b.dataset.rm });
      if (r.error) return;
      if (r.locked) return viewLocked();
      accounts = accounts.filter(a => a.id !== b.dataset.rm);
      b.closest('li').remove();
    }));
    app.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', () => editAccount(b.dataset.ed)));
    $('#keys').addEventListener('click', () => { try { chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); } catch (e) { /* not available */ } });
  }

  // Rename an account and its label, so two accounts on one site can be told apart.
  function editAccount(id) {
    const a = accounts.find(x => x.id === id);
    if (!a) return;
    app.innerHTML = '<form class="pane" id="f"><button class="textbtn back" type="button" id="back">Back to settings</button>' +
      '<h1>Edit account</h1><p>The code itself does not change.</p>' +
      '<label>Name<input class="field" id="issuer" maxlength="80" autocomplete="off" required></label>' +
      '<label>Account (optional)<input class="field" id="label" maxlength="120" autocomplete="off" placeholder="work, personal, you@example.com"></label>' +
      '<label>Websites<input class="field" id="sites" autocomplete="off" spellcheck="false" placeholder="app.example.com"></label>' +
      '<p class="fine">Offered first on exactly these addresses. A subdomain counts as its own website. Separate several with commas.</p>' +
      '<p id="msg" hidden></p><button class="btn primary" type="submit">Save</button></form>';
    enter();
    $('#issuer').value = a.issuer; $('#label').value = a.label;
    const before = (a.sites || []).join(', ');
    $('#sites').value = before;
    $('#issuer').focus(); $('#issuer').select();
    $('#back').addEventListener('click', viewSettings);
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      const msg = { type: 'rename', id, issuer: $('#issuer').value, label: $('#label').value };
      if ($('#sites').value !== before) msg.websites = $('#sites').value;
      const r = await guarded(msg);
      if (r.locked) return viewLocked();
      if (r.error) { const m = $('#msg'); m.hidden = false; m.className = 'err'; m.textContent = r.error === 'empty-name' ? 'Give it a name.' : r.error === 'bad-website' ? 'Check the website addresses, for example app.example.com.' : 'That could not be saved.'; return; }
      await load();
      viewSettings();
    });
  }

  // ---------- the re-check before sensitive changes ----------
  // A cover over the current view asking for the PIN (or master password). Resolves true when passed.
  async function reauth() {
    const s = await api({ type: 'status' });
    return new Promise(resolve => {
      const c = document.createElement('div');
      c.className = 'reauth';
      document.body.appendChild(c);
      const done = ok => { c.remove(); resolve(ok); };
      const draw = usePin => {
        c.innerHTML = '<form class="pane lockpane"><h1>Confirm it\'s you</h1><p class="rmsg">' + (usePin ? 'Enter your PIN to make this change.' : 'Enter your master password to make this change.') + '</p>' +
          (usePin ? '<div class="rpin"></div><button class="textbtn back rpw" type="button">Use master password</button>'
            : '<input class="field" type="password" aria-label="Master password" placeholder="Master password" autocomplete="current-password"><button class="btn primary" type="submit">Confirm</button>') +
          '<button class="textbtn back rno" type="button">Cancel</button></form>';
        const msg = $('.rmsg', c);
        $('.rno', c).addEventListener('click', () => done(false));
        $('form', c).addEventListener('submit', async e => {
          e.preventDefault();
          if (usePin) return;
          const r = await api({ type: 'reauth', password: $('input', c).value });
          if (r.ok) return done(true);
          msg.className = 'rmsg err'; msg.textContent = 'That password does not open this vault.';
        });
        if (!usePin) { $('input', c).focus(); return; }
        $('.rpw', c).addEventListener('click', () => draw(false));
        const field = pin($('.rpin', c), { onComplete: async v => {
          field.busy(true);
          const r = await api({ type: 'reauth', pin: v });
          if (r.ok) return done(true);
          if (r.error !== 'wrong-pin') return draw(false);
          field.busy(false); field.wrong();
          msg.className = 'rmsg err'; msg.textContent = 'Wrong PIN. ' + r.left + ' tries left.';
        } });
        field.focus();
      };
      draw(!!s.pin && !s.upgrade);
    });
  }
  async function ensureFresh() { return (await api({ type: 'elevated' })).ok ? true : reauth(); }
  // Sends a change, asking for the re-check if the vault wants one.
  async function guarded(msg) {
    let r = await api(msg);
    if (r.error === 'reauth' && await reauth()) r = await api(msg);
    return r;
  }

  function viewChangePassword() {
    app.innerHTML = '<form class="pane" id="f"><button class="textbtn back" type="button" id="back">Back to settings</button><h1>Master password</h1>' +
      '<p>At least 10 characters. There is no reset, so keep it somewhere safe.</p>' +
      '<label>Current password<input class="field" id="cur" type="password" autocomplete="current-password" required></label>' +
      '<label>New password<input class="field" id="n1" type="password" autocomplete="new-password" required></label>' +
      '<label>Type it again<input class="field" id="n2" type="password" autocomplete="new-password" required></label>' +
      '<p id="msg" hidden></p><button class="btn primary" type="submit">Change password</button></form>';
    enter(); $('#cur').focus();
    $('#back').addEventListener('click', viewSettings);
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      const msg = $('#msg');
      const fail = t => { msg.hidden = false; msg.className = 'err'; msg.textContent = t; shake($('#f')); };
      if ($('#n1').value !== $('#n2').value) return fail('The two new passwords are not the same.');
      const r = await api({ type: 'change-password', current: $('#cur').value, next: $('#n1').value });
      if (r.error) return fail({ 'wrong-password': 'The current password is not right.', 'short-password': 'Use at least 10 characters.', 'weak-password': ERRORS['weak-password'] }[r.error] || 'That could not be changed.');
      await viewSettings();
      if (r.bioOff) { const p = document.createElement('p'); p.className = 'fine'; p.textContent = sensor + ' was switched off. Turn it on again to use it.'; $('h1').after(p); }
    });
  }

  // ---------- the clock ----------
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let reloading = false;
  function frame() {
    const now = Date.now();
    document.querySelectorAll('[data-hand]').forEach(g => {
      const span = (+g.dataset.hand || 30) * 1000;
      const ms = calm ? Math.floor((now % span) / 1000) * 1000 : now % span;
      g.setAttribute('transform', 'rotate(' + (ms / span * 360).toFixed(2) + ' 50 50)');
    });
    const left = Math.ceil((30000 - (now % 30000)) / 1000), secs = document.getElementById('secs');
    if (secs && secs.textContent !== left + 's') secs.textContent = left + 's';
    document.body.classList.toggle('late', left <= 5);
    if (secs && !reloading && stepKey() !== steps) {
      reloading = true;
      load().then(ok => { reloading = false; if (ok) paintCodes(); });
    }
    requestAnimationFrame(frame);
  }

  (async () => {
    await loadShortcut();
    const s = await api({ type: 'status' });
    if (s.error && s.exists === undefined) { app.innerHTML = '<div class="pane">' + MARK + '<p class="err">Wardkey could not start. Reload the extension from chrome://extensions.</p></div>'; return; }
    if (!s.exists) viewSetup();
    else if (s.locked) await viewLocked();
    else await viewList();
    requestAnimationFrame(frame);
  })();
})();
