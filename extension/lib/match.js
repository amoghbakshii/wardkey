// Pure decisions, kept free of the DOM so they can be tested:
// which site an account belongs to, which input is a code field, when a page is
// a 2FA setup page, and where a page rectangle lands in a screenshot.
(function (root) {
  const TWO_PART = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.in', 'co.jp',
    'co.nz', 'co.za', 'co.kr', 'com.br', 'com.mx', 'com.sg', 'com.tr', 'com.cn', 'com.hk', 'com.tw', 'com.ar']);

  // Hosting services where every customer gets a subdomain: each one is its own site.
  const SHARED = ['github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com',
    'appspot.com', 'herokuapp.com', 'azurewebsites.net', 'cloudfront.net', 'amazonaws.com', 'blogspot.com', 'onrender.com',
    'ngrok.io', 'ngrok-free.app', 'repl.co', 'replit.app', 'glitch.me', 'fly.dev', 'surge.sh', 'wordpress.com', 'myshopify.com'];

  // Best-effort "site" for a hostname: accounts.google.com -> google.com
  function siteOf(host) {
    host = String(host || '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
    if (!host || /^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host;
    const parts = host.split('.');
    const shared = SHARED.find(s => host === s || host.endsWith('.' + s));
    if (shared) return host === shared ? host : parts.slice(-(shared.split('.').length + 1)).join('.');
    const n = TWO_PART.has(parts.slice(-2).join('.')) ? 3 : 2;
    return parts.slice(-n).join('.');
  }

  // The exact website address an account belongs to: app.example.com and example.com are
  // different places. Only a leading "www." is ignored. Accepts a hostname or a whole URL.
  function addressOf(text) {
    let t = String(text || '').trim();
    if (!t) return '';
    try { t = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : 'https://' + t).hostname; } catch (e) { return ''; }
    return t.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  }

  // An account is offered only on addresses it is tied to. Names are never guessed from: a
  // site called "paypal.xyz" proves nothing about being PayPal.
  function accountMatchesHost(account, host) {
    const site = siteOf(host);
    if (!site) return false;
    // Tied to exact addresses: those and no others.
    if ((account.urls || []).length) return account.urls.includes(addressOf(host));
    // Saved by an older version with only its domain, until first use.
    return (account.hosts || []).includes(site) && !SHARED.includes(site);
  }

  function matchAccounts(accounts, host) {
    const hits = (accounts || []).filter(a => accountMatchesHost(a, host));
    // An account saved for this exact address wins over looser matches.
    const exact = hits.filter(a => (a.urls || []).length);
    return exact.length ? exact : hits;
  }

  const CODE_WORDS = /(otp|totp|2fa|mfa|two.?factor|two.?step|twostep|one.?time|verification.?code|verify.?code|auth(entication|enticator|y)?.?code|security.?code|login.?code|pass.?code|6.?digit|six.?digit)/i;
  const NOT_CODE = /(zip|postal|phone|mobile|card|cvv|cvc|promo|coupon|voucher|captcha|search|e-?mail|user.?name|address|amount|quantity)/i;
  const TEXTY = new Set(['', 'text', 'tel', 'number', 'password']);

  // f: { type, autocomplete, name, id, placeholder, ariaLabel, labelText, maxLength, inputMode, pattern }
  // Returns a score; 2 or more means "this is a 2FA code field".
  function scoreField(f) {
    const type = String(f.type || '').toLowerCase();
    if (!TEXTY.has(type)) return 0;
    const ac = String(f.autocomplete || '').toLowerCase();
    let score = 0;
    if (ac.includes('one-time-code')) score += 3;
    else if (/(password|username|email|cc-|tel|address|name)/.test(ac)) score -= 3;
    const words = [f.name, f.id, f.placeholder, f.ariaLabel, f.labelText].filter(Boolean).join(' ');
    if (CODE_WORDS.test(words)) score += 2;
    if (NOT_CODE.test(words)) score -= 3;
    const max = Number(f.maxLength);
    const numeric = String(f.inputMode || '').toLowerCase() === 'numeric' || type === 'tel' || type === 'number' ||
      /\\d|\[0-9\]/.test(String(f.pattern || ''));
    if (max >= 6 && max <= 8 && numeric) score += 1;
    if (type === 'password' && !ac.includes('one-time-code') && !CODE_WORDS.test(words)) score -= 3;
    return score;
  }

  const SETUP_WORDS = /(authenticator|authentication app|two[- ]factor|two[- ]step|2[- ]step|2fa|multi[- ]factor|otpauth|verification app|scan (this|the) (qr|bar)?\s?code|scan the image|set ?up key)/i;
  function mentionsSetup(text) { return SETUP_WORDS.test(String(text || '')); }

  // Could an element of this size be a QR code?
  function isQrCandidate(w, h) {
    if (w < 80 || h < 80 || w > 640 || h > 640) return false;
    const ratio = w / h;
    return ratio > 0.9 && ratio < 1.1;
  }

  // Page rectangle (CSS px, relative to the viewport) -> pixel rectangle in a screenshot.
  function cropRect(rect, viewportWidth, imageWidth, imageHeight, padCss) {
    const scale = imageWidth / viewportWidth;
    const pad = (padCss || 0) * scale;
    const x0 = Math.max(0, Math.floor(rect.x * scale - pad));
    const y0 = Math.max(0, Math.floor(rect.y * scale - pad));
    const x1 = Math.min(imageWidth, Math.ceil((rect.x + rect.w) * scale + pad));
    const y1 = Math.min(imageHeight, Math.ceil((rect.y + rect.h) * scale + pad));
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  const api = { siteOf, addressOf, accountMatchesHost, matchAccounts, scoreField, mentionsSetup, isQrCandidate, cropRect };
  root.LK = Object.assign(root.LK || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
