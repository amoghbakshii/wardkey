// The confirmation window. It opens when a page wants a code filled or an account added,
// and asks for the PIN or the fingerprint / face. Only passing it lets the action run.
(() => {
  const app = document.getElementById('app');
  const { api, pin, bio, sensorName } = WK;
  const nonce = window.__nonce || new URLSearchParams(location.search).get('n') || '';
  const $ = s => app.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7.5" cy="12" r="4.6" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12.1 12H22M17.4 12v3.6M20.6 12v2.6" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>';
  // Concentric ridges: a fingerprint without being a clip-art one.
  const RIDGES = '<svg class="ridges" viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M10 20a14 14 0 0 1 28 0"/><path d="M15 38c-2-5-2-11-2-15a11 11 0 0 1 22 0c0 5 1 9 3 13"/><path d="M20 41c-1-6-1-11-1-18a5 5 0 0 1 10 0c0 7 1 13 3 18"/><path d="M24.5 24c0 6 .5 11 2 16"/></svg>';
  const WHAT = { fill: 'fill a code on', accept: 'add an account from', 'unlock-fill': 'fill a code on', unlock: 'unlock Wardkey', 'enroll-bio': '' };
  const sensor = sensorName();

  const closeWindow = () => WK.closeWindow(nonce);
  let info = null;

  function frame(inner) {
    app.innerHTML = '<div class="pane vpane"><div class="mark">' + KEY + 'Wardkey</div>' + inner + '</div>';
    app.classList.remove('enter'); void app.offsetWidth; app.classList.add('enter');
  }
  function toDone(text) {
    frame('<div class="vdone"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M14 25l7 7 13-15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><p>' + esc(text) + '</p></div>');
    setTimeout(closeWindow, 650);
  }
  function why(code) {
    return {
      cancelled: 'That was cancelled. Try again or use your PIN.',
      unsupported: 'This computer cannot unlock Wardkey with ' + sensor + '. Use your PIN.',
      failed: sensor + ' did not work. Use your PIN.',
    }[code] || '';
  }

  // ---------- the ask ----------
  const heading = () => {
    const who = info.show ? '<div class="vwho"><span class="plate">' + esc((info.show.issuer.trim()[0] || '?').toUpperCase()) + '</span><span><b>' + esc(info.show.issuer) + '</b>' +
      (info.show.label ? '<i>' + esc(info.show.label) + '</i>' : '') + '</span></div>' : '';
    const where = info.host ? '<p class="vwhere">to ' + esc(WHAT[info.kind] === undefined ? 'continue on' : WHAT[info.kind]) + ' <b>' + esc(info.host) + '</b></p>' : '<p class="vwhere">to ' + esc(WHAT[info.kind] || 'continue') + '</p>';
    const saves = info.saves ? '<p class="vmsg err">' + esc(info.host) + ' will be saved on this account. Continue only if you trust this address.</p>' : '';
    return '<h1>Confirm it\'s you</h1>' + where + who + saves;
  };
  const foot = extra => '<p id="msg" class="vmsg" hidden></p><div class="vfoot">' + extra + '<button class="textbtn" type="button" id="cancel">Cancel</button></div>';

  function ask() { if (info.bio) return askSensor(); askPin(); }

  // While the fingerprint / face prompt is up there is no PIN box to type into: otherwise the
  // PIN gets half typed just as the system prompt appears. The PIN comes only if asked for,
  // or if the prompt is cancelled or fails.
  function askSensor() {
    frame(heading() + '<div class="vspin">' + RIDGES + '</div><p class="vor">Waiting for ' + esc(sensor) + '</p>' +
      foot('<button class="textbtn" type="button" id="usepin">' + (info.pin ? 'Use PIN instead' : 'Use master password') + '</button>'));
    $('#cancel').addEventListener('click', closeWindow);
    $('#usepin').addEventListener('click', () => { stopSensor(); askPin(); });
    useBio();
  }

  function askPin(note, bad) {
    if (!info.pin) return askPassword(note || (info.pinSaved ? 'Chrome was restarted. Enter your master password once, and your PIN works after that.' : info.kind === 'unlock' ? '' : 'Set a PIN in Wardkey to confirm faster.'));
    frame(heading() + '<p class="vor">Enter your PIN</p><div id="pin"></div>' +
      (info.bio ? '<button class="textbtn" type="button" id="bio">Use ' + esc(sensor) + '</button>' : '') +
      foot('<button class="textbtn" type="button" id="pw">Use master password</button>'));
    $('#cancel').addEventListener('click', closeWindow);
    $('#pw').addEventListener('click', () => askPassword());
    if (info.bio) $('#bio').addEventListener('click', askSensor);
    const field = pin($('#pin'), { onComplete: async v => {
      field.busy(true);
      const r = await api({ type: 'verify', nonce, auth: { method: 'pin', pin: v } });
      if (r.ok) { field.right(); return toDone('Confirmed'); }
      if (r.error === 'expired') return expired();
      field.busy(false);
      if (r.error === 'pin-locked') return askPassword('Too many wrong PINs. Use your master password.');
      field.wrong();
      say(r.left === 1 ? 'Wrong PIN. 1 try left.' : 'Wrong PIN. ' + (r.left || 0) + ' tries left.', true);
    } });
    field.focus();
    say(note, bad);
  }
  function say(text, bad) { const m = $('#msg'); if (!m) return; m.hidden = !text; m.textContent = text || ''; m.classList.toggle('err', !!bad); }
  function expired(code) { frame('<h1>' + (code && code !== 'expired' ? 'Wardkey could not open this' : 'That request timed out') + '</h1><p class="vwhere">' + (code && code !== 'expired' ? 'Reload Wardkey at chrome://extensions, close this window and try again. (' + esc(code) + ')' : 'Close this window and try again from the page or the popup.') + '</p><div class="vfoot"><button class="textbtn" type="button" id="cancel">Close</button></div>'); $('#cancel').addEventListener('click', closeWindow); }

  let sensing = null;       // the AbortController of the prompt that is up, if any
  function stopSensor() { if (sensing) { sensing.abort(); sensing = null; } }
  async function useBio() {
    stopSensor();
    const mine = sensing = new AbortController();
    const b = await api({ type: 'bio-info' });
    if (sensing !== mine) return;
    let r = b.error ? { error: 'failed' } : await bio.unlock(b, mine.signal);
    if (sensing !== mine) return;       // the user moved to the PIN meanwhile
    if (r.ok) r = await api({ type: 'verify', nonce, auth: { method: 'bio', wrapKey: r.wrapKey } });
    sensing = null;
    if (r.ok) return toDone('Confirmed');
    if (r.error === 'expired') return expired();
    askPin(why(r.error === 'wrong-key' ? 'failed' : r.error), r.error !== 'cancelled');
  }

  function askPassword(note) {
    stopSensor();
    frame('<form id="f"><h1>Master password</h1><p class="vwhere">' + esc(typeof note === 'string' && note ? note : 'Enter it to continue.') + '</p>' +
      (info.saves ? '<p class="vmsg err">' + esc(info.host) + ' will be saved on this account. Continue only if you trust this address.</p>' : '') +
      '<input class="field" id="p" type="password" autocomplete="current-password" aria-label="Master password" placeholder="Master password">' +
      '<p id="msg" class="vmsg" hidden></p><button class="btn primary" type="submit">Continue</button>' +
      '<div class="vfoot"><button class="textbtn" type="button" id="cancel">Cancel</button></div></form>');
    $('#cancel').addEventListener('click', closeWindow);
    $('#p').focus();
    $('#f').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('button[type=submit]');
      btn.disabled = true; btn.classList.add('working');
      const r = await api({ type: 'verify', nonce, auth: { method: 'password', password: $('#p').value } });
      if (r.ok) return toDone('Confirmed');
      if (r.error === 'expired') return expired();
      btn.disabled = false; btn.classList.remove('working');
      say('That password does not open this vault.', true);
      $('#p').select();
    });
  }

  // ---------- setting up fingerprint / face ----------
  async function enroll() {
    frame('<h1>Use ' + esc(sensor) + '</h1><p class="vwhere">Approve with ' + esc(sensor) + ' when your computer asks.</p><div class="vspin">' + RIDGES + '</div><p id="msg" class="vmsg" hidden></p>' +
      '<div class="vfoot"><button class="textbtn" type="button" id="cancel">Cancel</button></div>');
    $('#cancel').addEventListener('click', closeWindow);
    // Use the passkey made earlier if there is one; a new one only when there is none.
    // Asking to make one while an old one exists is refused by Chrome without any dialog,
    // and only then is the old one used. A missing one is simply made again.
    const old = await api({ type: 'bio-cred' });
    let r = await bio.enroll(old.error ? null : old);
    if (r.error === 'exists') r = await bio.reuse(old);
    if (r.ok) {
      const s = await api({ type: 'bio-enroll', id: r.id, salt: r.salt, wrapKey: r.wrapKey });
      if (s.ok) { await api({ type: 'verify-done', nonce }); return toDone(sensor + ' is on'); }
      say('Wardkey is locked. Unlock it and try again.', true);
      return;
    }
    say({ cancelled: 'That was cancelled.', unsupported: 'This computer cannot unlock Wardkey with ' + sensor + '. Your PIN keeps working.' }[r.error] || sensor + ' could not be set up. Your PIN keeps working.', r.error !== 'cancelled');
  }

  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeWindow(); });
  (async () => {
    info = await api({ type: 'verify-info', nonce });
    if (info.error) return expired(info.error);
    if (info.kind === 'enroll-bio') return enroll();
    ask();
  })();
})();
