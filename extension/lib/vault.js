// Encryption for the vault: PBKDF2-SHA256 turns the master password into a key,
// AES-256-GCM seals the accounts. A wrong password fails the GCM check and throws.
(function (root) {
  const ITERATIONS = 600000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function toB64(bytes) {
    let s = '';
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function fromB64(str) {
    const s = atob(str);
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }
  function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }

  async function deriveKey(password, salt, iterations) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: iterations || ITERATIONS, hash: 'SHA-256' }, base, 256);
    return new Uint8Array(bits);
  }

  async function seal(rawKey, data) {
    const iv = randomBytes(12);
    const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data)));
    return { iv: toB64(iv), ct: toB64(ct) };
  }

  async function open(rawKey, box) {
    const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
    let pt;
    try {
      pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.ct));
    } catch (e) { throw new Error('wrong-password'); }
    return JSON.parse(dec.decode(pt));
  }

  const api = { ITERATIONS, toB64, fromB64, randomBytes, deriveKey, seal, open };
  root.LK = Object.assign(root.LK || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
