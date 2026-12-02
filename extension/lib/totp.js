// Time-based one-time passwords (RFC 6238) and otpauth:// setup links.
// Loaded as a plain script in the extension and with require() in the tests.
(function (root) {
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const HASHES = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

  function cleanSecret(s) {
    return String(s || '').replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  }

  function base32Decode(input) {
    const s = cleanSecret(input);
    if (!s || /[^A-Z2-7]/.test(s)) throw new Error('bad-secret');
    const out = [];
    let bits = 0, value = 0;
    for (const ch of s) {
      value = ((value << 5) | ALPHABET.indexOf(ch)) & 0xfff;
      bits += 5;
      if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 0xff); }
    }
    if (!out.length) throw new Error('bad-secret');
    return new Uint8Array(out);
  }

  async function hotp(keyBytes, counter, opts) {
    const digits = (opts && opts.digits) || 6;
    const hash = HASHES[(opts && opts.algorithm) || 'SHA1'];
    if (!hash) throw new Error('bad-algorithm');
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign']);
    const msg = new ArrayBuffer(8);
    const view = new DataView(msg);
    view.setUint32(0, Math.floor(counter / 4294967296));
    view.setUint32(4, counter >>> 0);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
    const o = mac[mac.length - 1] & 15;
    const n = (((mac[o] & 127) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3]) >>> 0;
    return String(n % Math.pow(10, digits)).padStart(digits, '0');
  }

  // account: { secret, algorithm?, digits?, period? }
  function totp(account, nowMs) {
    const period = account.period || 30;
    const now = nowMs === undefined ? Date.now() : nowMs;
    return hotp(base32Decode(account.secret), Math.floor(now / 1000 / period), account);
  }

  function parseOtpauth(uri) {
    let u;
    try { u = new URL(String(uri).trim()); } catch (e) { throw new Error('not-otpauth'); }
    if (u.protocol !== 'otpauth:') throw new Error('not-otpauth');
    const type = (u.hostname || '').toLowerCase();
    if (type === 'hotp') throw new Error('hotp-unsupported');
    if (type !== 'totp') throw new Error('not-otpauth');

    let path = u.pathname.replace(/^\/+/, '');
    try { path = decodeURIComponent(path); } catch (e) { /* keep raw */ }
    let issuer = (u.searchParams.get('issuer') || '').trim();
    let label = path.trim();
    const colon = path.indexOf(':');
    if (colon > -1) {
      if (!issuer) issuer = path.slice(0, colon).trim();
      label = path.slice(colon + 1).trim();
    }
    const secret = cleanSecret(u.searchParams.get('secret'));
    base32Decode(secret); // throws bad-secret

    const algorithm = (u.searchParams.get('algorithm') || 'SHA1').toUpperCase().replace('-', '');
    if (!HASHES[algorithm]) throw new Error('bad-algorithm');
    const digits = parseInt(u.searchParams.get('digits') || '6', 10);
    const period = parseInt(u.searchParams.get('period') || '30', 10);
    if (!(digits >= 6 && digits <= 8)) throw new Error('bad-digits');
    if (!(period >= 5 && period <= 300)) throw new Error('bad-period');
    return { issuer: issuer || label || 'Account', label: issuer ? label : '', secret, algorithm, digits, period };
  }

  const api = { base32Decode, cleanSecret, hotp, totp, parseOtpauth };
  root.LK = Object.assign(root.LK || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
