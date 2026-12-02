// Pieces the popup and the confirmation window share: the PIN pad, and the
// fingerprint / face helpers (WebAuthn with the PRF extension).
//
// How biometrics unlock the vault: the device creates a passkey that only its sensor can use.
// With the PRF extension the same passkey also returns a secret that is the same every time
// the sensor approves, and nothing else can produce it. That secret seals a copy of the vault
// key. Nothing is stored that could open the vault without the sensor.
// This has to run in an extension page (never a web page), and in a window of its own,
// because a toolbar popup closes the moment the system sheet appears.
window.WK = (() => {
  const enc = new TextEncoder();
  const b64 = bytes => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
  const unb64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
  const rand = n => crypto.getRandomValues(new Uint8Array(n));

  const api = msg => new Promise(resolve => {
    try {
      chrome.runtime.sendMessage(msg, r => {
        void chrome.runtime.lastError;
        r = r || { error: 'no-reply' };
        resolve(r);
      });
    }
    catch (e) { resolve({ error: 'gone' }); }
  });

  // What the sensor is called on this computer.
  function sensorName() {
    const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    if (/mac/i.test(p)) return 'Touch ID';
    if (/win/i.test(p)) return 'Windows Hello';
    return 'fingerprint or face';
  }

  // ---------- PIN pad ----------
  // Six slots, one hidden input. Typing fills the slots; the sixth digit submits.
  function pin(host, opts) {
    opts = opts || {};
    host.textContent = '';
    const wrap = document.createElement('div');
    wrap.className = 'pin';
    wrap.setAttribute('role', 'group');
    const input = document.createElement('input');
    input.className = 'pin-in';
    input.type = 'password';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.maxLength = 6;
    input.spellcheck = false;
    input.setAttribute('aria-label', opts.label || '6-digit PIN');
    const slots = document.createElement('div');
    slots.className = 'pin-slots';
    slots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 6; i++) slots.appendChild(document.createElement('i'));
    wrap.append(slots, input);
    host.appendChild(wrap);

    let busy = false;
    const paint = () => {
      const n = input.value.length;
      [...slots.children].forEach((s, i) => { s.classList.toggle('on', i < n); s.classList.toggle('now', i === n && !busy); });
    };
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 6);
      paint();
      if (input.value.length === 6 && !busy && opts.onComplete) opts.onComplete(input.value);
    });
    input.addEventListener('focus', () => wrap.classList.add('focus'));
    input.addEventListener('blur', () => wrap.classList.remove('focus'));
    wrap.addEventListener('pointerdown', () => setTimeout(() => input.focus(), 0));
    paint();

    return {
      focus() { input.focus(); },
      clear() { input.value = ''; paint(); },
      busy(on) { busy = on; wrap.classList.toggle('busy', on); input.disabled = on; if (!on) input.focus(); paint(); },
      wrong() {
        wrap.classList.remove('wrong'); void wrap.offsetWidth; wrap.classList.add('wrong');
        setTimeout(() => { wrap.classList.remove('wrong'); input.value = ''; paint(); input.focus(); }, 520);
      },
      right() { wrap.classList.add('right'); },
    };
  }

  // ---------- fingerprint / face ----------
  async function sensorSecret(prfBytes) {
    const base = await crypto.subtle.importKey('raw', prfBytes, 'HKDF', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('wardkey-sensor-v1') }, base, 256);
    return b64(bits);
  }
  async function getSecret(idBytes, salt, signal) {
    const a = await navigator.credentials.get({ signal, publicKey: {
      challenge: rand(32), allowCredentials: [{ type: 'public-key', id: idBytes, transports: ['internal'] }],
      userVerification: 'required', timeout: 60000, extensions: { prf: { eval: { first: salt } } } } });
    const prf = a.getClientExtensionResults().prf;
    if (!(prf && prf.results && prf.results.first)) throw new Error('no-prf');
    return sensorSecret(prf.results.first);
  }
  function why(e) {
    const n = e && (e.name || e.message);
    if (n === 'NotAllowedError' || n === 'AbortError') return 'cancelled';
    if (n === 'no-prf' || n === 'NotSupportedError') return 'unsupported';
    return 'failed';
  }

  const bio = {
    async available() {
      try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); }
      catch (e) { return false; }
    },
    // Sets up the sensor for this vault. Returns { id, salt, wrapKey } to hand to the worker.
    async enroll(old) {
      const salt = rand(32);
      try {
        const cred = await navigator.credentials.create({ publicKey: {
          // If this vault already has a passkey, Chrome refuses to make a second one.
          excludeCredentials: old ? [{ type: 'public-key', id: unb64(old.id), transports: ['internal'] }] : [],
          challenge: rand(32), rp: { name: 'Wardkey' },
          user: { id: rand(16), name: 'wardkey', displayName: 'Wardkey' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
          timeout: 60000, extensions: { prf: { eval: { first: salt } } } } });
        const ext = cred.getClientExtensionResults().prf;
        if (!(ext && ext.enabled !== false)) throw new Error('no-prf');
        const id = new Uint8Array(cred.rawId);
        // Some systems answer at creation; others need a second touch.
        const wrapKey = ext.results && ext.results.first ? await sensorSecret(ext.results.first) : await getSecret(id, salt);
        return { ok: true, id: b64(id), salt: b64(salt), wrapKey };
      } catch (e) { return { error: e && e.name === 'InvalidStateError' ? 'exists' : why(e) }; }
    },
    // Switches the sensor back on with the passkey that already exists: no new passkey is made.
    async reuse(info) {
      try { return { ok: true, id: info.id, salt: info.salt, wrapKey: await getSecret(unb64(info.id), unb64(info.salt)) }; }
      catch (e) { return { error: why(e) }; }
    },
    // Asks the sensor for the secret again. info is { id, salt } from the worker.
    // signal lets the caller call off the system prompt (for "Use PIN instead").
    async unlock(info, signal) {
      try { return { ok: true, wrapKey: await getSecret(unb64(info.id), unb64(info.salt), signal) }; }
      catch (e) { return { error: why(e) }; }
    },
  };

  // Closes the confirmation: the panel inside the page (by asking Wardkey to take it down),
  // or the window it lives in.
  function closeWindow(nonce) {
    if (window.top !== window) { api({ type: 'verify-close', nonce: nonce || '' }); return; }
    try { chrome.windows.getCurrent(w => { try { chrome.windows.remove(w.id); } catch (e) { window.close(); } }); }
    catch (e) { window.close(); }
  }

  return { api, pin, bio, sensorName, closeWindow };
})();
