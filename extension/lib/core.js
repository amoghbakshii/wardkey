// The vault's brain. It owns every read and write of secrets and answers messages
// from the popup (trusted) and from pages (untrusted: never given a secret).
// Storage and the clock are passed in, so the same code runs in the service worker,
// in the tests, and in the dev harness.
//
// How unlocking works. The vault is sealed with a key made from the master password.
// Six digits are too few to protect anything on disk, so the copy of that key which the
// PIN opens lives only in memory: after Chrome starts, the master password is needed once,
// and from then on the PIN works. On disk, the PIN's own key is kept sealed under the master
// key (`pinseal`), which is useless without the master password. A fingerprint or face sensor
// holds a real secret, so its copy may stay on disk. Wrong PINs are limited to 5.
// Messages are handled one at a time, so parallel requests cannot dodge a limit or lose a save.
(function (root) {
  const L = typeof module !== 'undefined' && module.exports
    ? Object.assign({}, require('./totp.js'), require('./vault.js'), require('./match.js'))
    : root.LK;

  const UNDO_WINDOW_MS = 2 * 60 * 1000;
  const PENDING_TTL_MS = 3 * 60 * 1000;
  const ELEVATED_MS = 2 * 60 * 1000;   // how long a re-check covers sensitive changes
  const MAX_PENDING = 20;         // setup codes parked at once (a page cannot fill storage)
  const MAX_URI = 2048;
  const MAX_SECRET = 128;         // base32 characters; real setup keys are 16 to 64
  const AUTOLOCK_CHOICES = [1, 5, 15, 60];
  const MAX_PIN_TRIES = 5;
  const PIN_RE = /^\d{6}$/;
  const COMMON = /^(password|passw0rd|p@ssw0rd|qwerty|iloveyou|welcome|admin|letmein|monkey|dragon|abc123|123456|111111|000000)[0-9!@#$%^&*.]*$/i;
  const weakPassword = p => COMMON.test(p) || new Set(p).size < 5 || /^\d+$/.test(p) ||
    'abcdefghijklmnopqrstuvwxyz'.includes(p.toLowerCase());
  const tooSimple = p => /^(\d)\1{5}$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p);

  function createCore(env) {
    const local = env.local, session = env.session;
    const now = env.now || (() => Date.now());
    const iterations = env.iterations || L.ITERATIONS;

    // confirm: ask before every fill, even while unlocked. On by default. (Stored as `askEvery`,
    // so the weaker value 1.0.2 saved on its own is not carried over.)
    // While unlocked, the copy inside the encrypted vault is the one obeyed, so editing the
    // readable copy on disk changes nothing.
    const tidy = s => ({ autolock: AUTOLOCK_CHOICES.includes(s && s.autolock) ? s.autolock : 5, askEvery: !(s && s.askEvery === false) });
    const getSettings = async key => {
      let s = null;
      if (key) { try { s = (await readVault(key)).prefs; } catch (e) { /* use the readable copy */ } }
      s = tidy(s || await local.get('settings'));
      return { autolock: s.autolock, confirm: s.askEvery };
    };

    async function lock() { await session.remove('key'); await session.remove('elevated'); }
    const elevate = () => session.set('elevated', now());
    async function elevated() { const at = await session.get('elevated'); return !!at && now() >= at && now() - at < ELEVATED_MS; }
    async function touch() { await session.set('seen', now()); }

    // Returns the raw key, or null when locked (including when auto-lock is due).
    async function currentKey() {
      const key = await session.get('key');
      if (!key) return null;
      const seen = (await session.get('seen')) || 0;
      const raw = L.fromB64(key);
      const { autolock } = await getSettings(raw);
      // A clock moved backwards locks too.
      if (now() < seen - 60000 || now() - seen > autolock * 60000) { await lock(); return null; }
      return raw;
    }

    async function readVault(key) {
      const box = await local.get('vault');
      return L.open(key, box);
    }
    async function writeVault(key, data) {
      const box = await local.get('vault');
      const sealed = await L.seal(key, data);
      await local.set('vault', { v: 1, salt: box.salt, iter: box.iter, iv: sealed.iv, ct: sealed.ct });
      await writeIndex(data);
    }
    // Names only (never a setup key), readable while locked, so the right account can be
    // offered beside a code field and the user is asked to confirm just once, on Fill.
    const indexOf = data => data.accounts.map(a => ({ id: a.id, issuer: a.issuer, label: a.label, period: a.period, digits: a.digits, hosts: a.hosts, urls: a.urls }));
    const writeIndex = data => local.set('index', indexOf(data));

    async function startSession(key, byPassword) {
      await session.set('key', L.toB64(key));
      await touch();
      const data = await readVault(key);
      if (!data.prefs) { data.prefs = tidy(await local.get('settings')); await writeVault(key, data); }
      // Vaults made before names were listed while locked get their list here.
      else await writeIndex(data);
      // Older versions kept the PIN copy on disk. It goes once the master password is known
      // to be remembered, never before (or someone could be locked out).
      if (byPassword) await local.remove('quick');
      if (byPassword || !(await session.get('quick'))) await armPin(key);
    }
    // Puts the PIN's copy of the vault key into memory.
    async function armPin(key) {
      const sealed = await local.get('pinseal');
      if (!sealed) return;
      let pinKey;
      try { pinKey = await L.open(key, sealed); } catch (e) { await local.remove('pinseal'); return; }
      const box = await wrap(L.fromB64(pinKey.k), key);
      await session.set('quick', { salt: pinKey.salt, iter: pinKey.iter, iv: box.iv, ct: box.ct, tries: 0 });
    }
    // The PIN copy in memory, or the one an older version left on disk.
    async function pinBox() {
      const q = await session.get('quick');
      if (q) return { q, where: session };
      const old = await local.get('quick');
      return old ? { q: old, where: local } : null;
    }
    async function checkPin(pin) {
      const found = await pinBox();
      if (!found) return { error: 'no-pin' };
      const { q, where } = found;
      // Count the try before checking it, so stopping the worker midway cannot dodge the limit.
      const tries = (q.tries || 0) + 1;
      await where.set('quick', Object.assign({}, q, { tries }));
      let key = null;
      try {
        const wrapKey = await L.deriveKey(String(pin || ''), L.fromB64(q.salt), q.iter);
        const k = await unwrap(wrapKey, q);
        if (await opensVault(k)) key = k;
      } catch (e) { /* wrong PIN */ }
      if (!key) {
        if (tries >= MAX_PIN_TRIES) {
          await where.remove('quick');
          if (where === session) await local.remove('pinseal');
          return { error: 'pin-locked' };
        }
        return { error: 'wrong-pin', left: MAX_PIN_TRIES - tries };
      }
      await where.set('quick', Object.assign({}, q, { tries: 0 }));
      return { key };
    }
    async function passwordKey(password) {
      const box = await local.get('vault');
      const key = await L.deriveKey(String(password || ''), L.fromB64(box.salt), box.iter);
      return (await opensVault(key)) ? key : null;
    }
    const wrap = (wrapKey, key) => L.seal(wrapKey, { k: L.toB64(key) });
    async function unwrap(wrapKey, box) { return L.fromB64((await L.open(wrapKey, box)).k); }
    async function opensVault(key) { try { await readVault(key); return true; } catch (e) { return false; } }

    const publicView = a => ({ id: a.id, issuer: a.issuer, label: a.label, period: a.period, digits: a.digits });
    async function withCode(a) { return Object.assign(publicView(a), { code: await L.totp(a, now()) }); }

    function newAccount(fields, host) {
      fields = Object.assign({}, fields, { issuer: clip(fields.issuer, 80), label: clip(fields.label, 120) });
      if (String(fields.secret || '').length > MAX_SECRET) throw new Error('bad-secret');
      const site = host ? L.siteOf(host) : '';
      return {
        id: L.toB64(L.randomBytes(9)).replace(/[+/=]/g, 'x'),
        issuer: String(fields.issuer || 'Account').slice(0, 80),
        label: String(fields.label || '').slice(0, 120),
        secret: L.cleanSecret(fields.secret),
        algorithm: fields.algorithm || 'SHA1',
        digits: fields.digits || 6,
        period: fields.period || 30,
        hosts: site ? [site] : [],
        urls: host ? [L.addressOf(host)].filter(Boolean) : [],
        added: now(),
      };
    }

    function fieldsFrom(msg) {
      if (msg.uri) return L.parseOtpauth(msg.uri);
      const secret = L.cleanSecret(msg.secret);
      if (/^otpauth:/i.test(String(msg.secret || '').trim())) return L.parseOtpauth(msg.secret);
      L.base32Decode(secret);
      if (secret.length < 16) throw new Error('short-secret');
      return { issuer: String(msg.issuer || '').trim() || 'Account', label: String(msg.label || '').trim(), secret,
        algorithm: 'SHA1', digits: 6, period: 30 };
    }

    async function pendingPut(fields) {
      const all = (await session.get('pending')) || {};
      for (const t of Object.keys(all)) if (now() - all[t].at > PENDING_TTL_MS) delete all[t];
      const keys = Object.keys(all).sort((a, b) => all[a].at - all[b].at);
      while (keys.length >= MAX_PENDING) delete all[keys.shift()];
      const token = L.toB64(L.randomBytes(12));
      all[token] = { at: now(), fields };
      await session.set('pending', all);
      return token;
    }

    const TRUSTED_ONLY = new Set(['create', 'unlock', 'unlock-pin', 'unlock-bio', 'set-pin', 'bio-info', 'bio-enroll',
      'bio-remove', 'bio-cred', 'list', 'add', 'remove', 'rename', 'settings', 'reauth', 'elevated',
      'change-password', 'would-save']);
    // No control or invisible direction characters: a QR must not be able to disguise a name.
    const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, n);

    // ctx: { trusted: boolean, host: string }
    // One message at a time.
    let queue = Promise.resolve();
    function handle(msg, ctx) {
      const result = queue.then(() => run(msg, ctx));
      queue = result.catch(() => {});
      return result;
    }
    async function run(msg, ctx) {
      ctx = ctx || {};
      const exists = !!(await local.get('vault'));
      const type = msg && msg.type;

      if (type === 'tick') { await currentKey(); return { ok: true }; }
      if (type === 'status') {
        const key = exists ? await currentKey() : null;
        const s = await getSettings(key);
        const found = exists ? await pinBox() : null;
        const bio = exists ? await local.get('bio') : null;
        return { exists, locked: !key, autolock: s.autolock, confirm: s.confirm, pin: !!found, bio: !!bio,
          left: found ? Math.max(0, MAX_PIN_TRIES - (found.q.tries || 0)) : 0,
          // A PIN is set up but needs the master password once since Chrome started.
          pinSaved: !!(exists && await local.get('pinseal')),
          upgrade: !!(exists && await local.get('quick')) };
      }
      if (type === 'lock') { await lock(); return { ok: true }; }

      if (TRUSTED_ONLY.has(type) && !ctx.trusted) return { error: 'forbidden' };

      if (type === 'create') {
        if (exists) return { error: 'exists' };
        const password = String(msg.password || '');
        if (password.length < 10) return { error: 'short-password' };
        if (weakPassword(password)) return { error: 'weak-password' };
        const salt = L.randomBytes(16);
        const key = await L.deriveKey(password, salt, iterations);
        const sealed = await L.seal(key, { accounts: [], prefs: tidy(await local.get('settings')) });
        for (const k of ['quick', 'pinseal', 'bio', 'biocred', 'index']) await local.remove(k);
        await session.remove('quick');
        await local.set('vault', { v: 1, salt: L.toB64(salt), iter: iterations, iv: sealed.iv, ct: sealed.ct });
        await startSession(key, true);
        await elevate();
        return { ok: true };
      }
      if (type === 'unlock') {
        if (!exists) return { error: 'no-vault' };
        const key = await passwordKey(msg.password);
        if (!key) return { error: 'wrong-password' };
        await startSession(key, true);
        await elevate();
        return { ok: true, pin: !!(await pinBox()) };
      }
      if (type === 'settings') {
        const key = exists ? await currentKey() : null;
        if (exists && !key) return { error: 'locked', locked: true };
        const current = await getSettings(key);
        const next = Object.assign({}, current);
        if (msg.autolock !== undefined) {
          const a = Number(msg.autolock);
          if (!AUTOLOCK_CHOICES.includes(a)) return { error: 'bad-setting' };
          next.autolock = a;
        }
        if (msg.confirm !== undefined) next.confirm = !!msg.confirm;
        // Making things weaker needs a fresh PIN or password.
        const weaker = next.autolock > current.autolock || (current.confirm && !next.confirm);
        if (weaker && !(await elevated())) return { error: 'reauth' };
        const prefs = { autolock: next.autolock, askEvery: next.confirm };
        if (key) { const data = await readVault(key); data.prefs = prefs; await writeVault(key, data); }
        await local.set('settings', prefs);
        return { ok: true, autolock: next.autolock, confirm: next.confirm };
      }

      if (!exists) return { error: 'no-vault', exists: false };

      // ---- the PIN ----
      if (type === 'unlock-pin') {
        const r = await checkPin(msg.pin);
        if (r.error) return r;
        await startSession(r.key, false);
        return { ok: true };
      }
      // A fresh proof, asked before changes that would help someone at an unlocked browser.
      if (type === 'reauth') {
        if (msg.password !== undefined) {
          const key = await passwordKey(msg.password);
          if (!key) return { error: 'wrong-password' };
          await startSession(key, true);
        } else {
          const r = await checkPin(msg.pin);
          if (r.error) return r;
          await startSession(r.key, false);
        }
        await elevate();
        return { ok: true };
      }
      if (type === 'elevated') return (await currentKey()) && (await elevated()) ? { ok: true } : { error: 'reauth' };
      if (type === 'change-password') {
        const old = await passwordKey(msg.current);
        if (!old) return { error: 'wrong-password' };
        const password = String(msg.next || '');
        if (password.length < 10) return { error: 'short-password' };
        if (weakPassword(password)) return { error: 'weak-password' };
        const data = await readVault(old);
        const pinKey = await local.get('pinseal');
        const pinData = pinKey ? await L.open(old, pinKey).catch(() => null) : null;
        const salt = L.randomBytes(16);
        const key = await L.deriveKey(password, salt, iterations);
        const sealed = await L.seal(key, data);
        const resealed = pinData ? await L.seal(key, pinData) : null;
        // The sensor's copy opens only the old key, so it is switched off.
        const hadBio = !!(await local.get('bio'));
        await local.remove('bio');
        await local.remove('quick');
        await local.set('vault', { v: 1, salt: L.toB64(salt), iter: iterations, iv: sealed.iv, ct: sealed.ct });
        if (resealed) await local.set('pinseal', resealed); else await local.remove('pinseal');
        await session.remove('quick');
        await startSession(key, true);
        return { ok: true, bioOff: hadBio };
      }
      if (type === 'set-pin') {
        const key = await currentKey();
        if (!key) return { error: 'locked', locked: true };
        const pin = String(msg.pin || '');
        if (!PIN_RE.test(pin)) return { error: 'bad-pin' };
        if (tooSimple(pin)) return { error: 'simple-pin' };
        if (await local.get('quick')) return { error: 'need-password' };
        if (!(await elevated())) return { error: 'reauth' };
        const salt = L.randomBytes(16);
        const pinKey = await L.deriveKey(pin, salt, iterations);
        await local.set('pinseal', await L.seal(key, { salt: L.toB64(salt), iter: iterations, k: L.toB64(pinKey) }));
        await armPin(key);
        await touch();
        return { ok: true };
      }

      // ---- fingerprint / face (the secret comes from the device sensor, see popup/shared.js) ----
      if (type === 'bio-info') {
        const b = await local.get('bio');
        return b ? { id: b.id, salt: b.salt } : { error: 'no-bio' };
      }
      // The passkey made for this vault, kept even while the sensor is switched off, so
      // switching it back on reuses it instead of adding another passkey to the keychain.
      if (type === 'bio-cred') {
        const b = (await local.get('bio')) || (await local.get('biocred'));
        return b ? { id: b.id, salt: b.salt } : { error: 'no-bio' };
      }
      if (type === 'bio-enroll') {
        const key = await currentKey();
        if (!key) return { error: 'locked', locked: true };
        let wrapKey;
        try { wrapKey = L.fromB64(String(msg.wrapKey || '')); } catch (e) { return { error: 'bad-key' }; }
        if (wrapKey.length !== 32 || !msg.id || !msg.salt) return { error: 'bad-key' };
        if (!(await elevated())) return { error: 'reauth' };
        const sealed = await wrap(wrapKey, key);
        await local.set('bio', { id: String(msg.id), salt: String(msg.salt), iv: sealed.iv, ct: sealed.ct });
        await local.set('biocred', { id: String(msg.id), salt: String(msg.salt) });
        await touch();
        return { ok: true };
      }
      if (type === 'unlock-bio') {
        const b = await local.get('bio');
        if (!b) return { error: 'no-bio' };
        let key = null;
        try { key = await unwrap(L.fromB64(String(msg.wrapKey || '')), b); } catch (e) { /* wrong sensor secret */ }
        if (!key || !(await opensVault(key))) return { error: 'wrong-key' };
        await startSession(key, false);
        return { ok: true };
      }
      if (type === 'bio-remove') {
        const b = await local.get('bio');
        if (b) await local.set('biocred', { id: b.id, salt: b.salt });
        await local.remove('bio');
        return { ok: true };
      }

      // A setup code was read from a page. Park it; nothing is saved until 'accept'.
      if (type === 'found') {
        let fields;
        if (typeof msg.uri !== 'string' || msg.uri.length > MAX_URI) return { error: 'no-otp' };
        try { fields = L.parseOtpauth(msg.uri); if (fields.secret.length > MAX_SECRET) throw new Error('no-otp'); } catch (e) { return { error: e.message === 'hotp-unsupported' ? 'hotp-unsupported' : 'no-otp' }; }
        const key = await currentKey();
        let duplicate = false;
        if (key) duplicate = (await readVault(key)).accounts.some(a => a.secret === fields.secret);
        const token = await pendingPut(fields);
        return { token, issuer: clip(fields.issuer, 80), label: clip(fields.label, 120), period: fields.period, digits: fields.digits, duplicate, locked: !key };
      }

      const key = await currentKey();
      // Would filling this account here save a new website on it? Shown before confirming.
      if (type === 'would-save') {
        const list = key ? (await readVault(key)).accounts : (await local.get('index')) || [];
        const a = list.find(x => x.id === msg.id);
        const address = L.addressOf(msg.host);
        return { saves: !!(a && address && !(a.urls || []).includes(address)) };
      }
      if (!key && (type === 'match' || type === 'choices')) {
        const index = await local.get('index');
        if (type === 'choices') return index ? { locked: true, accounts: index.map(publicView) } : { error: 'locked', locked: true };
        const hits = L.matchAccounts(index || [], ctx.host);
        return { exists: true, locked: true, matches: hits.map(publicView), others: (index || []).length - hits.length };
      }
      if (type === 'match') {
        const { accounts } = await readVault(key);
        const { confirm } = await getSettings(key);
        const hits = L.matchAccounts(accounts, ctx.host);
        // When every fill has to be confirmed, the page never even sees the digits.
        return { exists: true, locked: false, confirm, others: accounts.length - hits.length,
          matches: await Promise.all(hits.map(a => (confirm ? publicView(a) : withCode(a)))) };
      }
      if (!key) return { error: 'locked', locked: true };

      // Filling a code or adding an account from a page needs the user's confirmation (PIN,
      // fingerprint or face) in the Wardkey window, unless they turned that off.
      // ctx.confirmed is set only by the gate after the user passed; a message cannot set it.
      if (!ctx.trusted && !ctx.confirmed && (type === 'fill' || type === 'accept')) {
        if ((await getSettings(key)).confirm) return { error: 'needs-verify' };
        // Saving a new website on an account is always confirmed, whatever the setting.
        if (type === 'fill' && msg.link) {
          const a = (await readVault(key)).accounts.find(x => x.id === msg.id);
          if (a && !(a.urls || []).includes(L.addressOf(ctx.host))) return { error: 'needs-verify' };
        }
      }

      const vault = await readVault(key);
      await touch();

      // The popup also shows which websites each account is saved for.
      const sitesOf = a => ((a.urls || []).length ? a.urls : a.hosts || []);
      if (type === 'list') return { accounts: await Promise.all(vault.accounts.map(async a => Object.assign(await withCode(a), { sites: sitesOf(a) }))) };
      if (type === 'choices') return { accounts: vault.accounts.map(publicView) };

      if (type === 'fill') {
        const a = vault.accounts.find(x => x.id === msg.id);
        if (!a) return { error: 'gone' };
        // Remember the exact address: when the user picks this account on a new one (link), or
        // the first time an account saved the old way is used.
        const address = L.addressOf(ctx.host);
        const first = !(a.urls || []).length && L.accountMatchesHost(a, ctx.host);
        if (!ctx.trusted && address && (msg.link || first) && !(a.urls || []).includes(address)) {
          a.urls = (a.urls || []).concat(address);
          await writeVault(key, vault);
        }
        return { code: await L.totp(a, now()), period: a.period };
      }
      if (type === 'add') {
        let fields;
        if (String(msg.secret || '').length > MAX_URI || String(msg.uri || '').length > MAX_URI) return { error: 'bad-secret' };
        try { fields = fieldsFrom(msg); } catch (e) { return { error: e.message }; }
        if (vault.accounts.some(a => a.secret === fields.secret)) return { error: 'duplicate' };
        let a;
        try { a = newAccount(fields, ''); } catch (e) { return { error: e.message }; }
        vault.accounts.push(a);
        await writeVault(key, vault);
        return { ok: true, account: await withCode(a) };
      }
      if (type === 'accept') {
        const all = (await session.get('pending')) || {};
        const p = all[msg.token];
        if (!p) return { error: 'expired' };
        const dup = vault.accounts.find(a => a.secret === p.fields.secret);
        if (dup) return { error: 'duplicate', account: publicView(dup) };
        const a = newAccount(p.fields, ctx.host);
        if (msg.name) a.issuer = clip(msg.name, 80) || a.issuer;
        vault.accounts.push(a);
        await writeVault(key, vault);
        delete all[msg.token];
        await session.set('pending', all);
        return { ok: true, account: await withCode(a) };
      }
      if (type === 'remove' || type === 'undo') {
        const a = vault.accounts.find(x => x.id === msg.id);
        if (!a) return { ok: true };
        if (type === 'remove' && !(await elevated())) return { error: 'reauth' };
        // A page may only take back an account that was just added from that same site.
        if (type === 'undo' && (now() - a.added > UNDO_WINDOW_MS || !(a.urls || []).includes(L.addressOf(ctx.host)))) return { error: 'forbidden' };
        vault.accounts = vault.accounts.filter(x => x.id !== msg.id);
        await writeVault(key, vault);
        return { ok: true };
      }
      // Give an account your own name and label, so two accounts on one site can be told apart.
      if (type === 'rename') {
        const a = vault.accounts.find(x => x.id === msg.id);
        if (!a) return { error: 'gone' };
        const issuer = clip(msg.issuer, 80), label = clip(msg.label, 120);
        if (!issuer) return { error: 'empty-name' };
        a.issuer = issuer; a.label = label;
        // Websites, only when the user changed them. Clearing them all lets the name be matched again.
        if (msg.websites !== undefined) {
          const typed = String(msg.websites).slice(0, 2000).split(/[\s,]+/).filter(Boolean);
          const urls = typed.map(L.addressOf);
          if (urls.some(u => !u) || urls.length > 20) return { error: 'bad-website' };
          if (!(await elevated())) return { error: 'reauth' };
          a.urls = [...new Set(urls)];
          a.hosts = [];
        }
        await writeVault(key, vault);
        return { ok: true, account: publicView(a) };
      }
      return { error: 'unknown' };
    }

    return { handle };
  }

  const api = { createCore, MAX_PIN_TRIES };
  root.LK = Object.assign(root.LK || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
