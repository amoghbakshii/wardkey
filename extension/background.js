// Service worker: wires Chrome to the vault core, and reads QR codes out of
// screenshots of the visible tab. Screenshots stay in memory and are never stored or sent.
importScripts('vendor/jsQR.js', 'lib/totp.js', 'lib/vault.js', 'lib/match.js', 'lib/core.js', 'lib/gate.js');

const area = a => ({
  get: async k => (await a.get(k))[k],
  set: (k, v) => a.set({ [k]: v }),
  remove: k => a.remove(k),
});
// Only Wardkey's own pages and this worker may touch storage; page scripts get nothing,
// not even the sealed vault (which an attacker could otherwise try to guess offline).
for (const a of [chrome.storage.local, chrome.storage.session]) {
  try { a.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }); } catch (e) { /* already the default */ }
}
const core = LK.createCore({ local: area(chrome.storage.local), session: area(chrome.storage.session) });

const VERIFY_URL = chrome.runtime.getURL('popup/verify.html');

// The confirmation opens as a panel inside the page that asked (an extension frame the
// page cannot read or script). Only when that is not possible does a small window open.
const toPage = (req, message) => chrome.tabs.sendMessage(req.tabId, message, req.documentId ? { documentId: req.documentId } : { frameId: 0 });
const gate = LK.createGate({
  core,
  session: area(chrome.storage.session),
  async openWindow(nonce, req) {
    if (req && req.tabId != null) {
      try { const r = await toPage(req, { type: 'gate-open', nonce }); if (r && r.ok) return 'f:' + nonce; } catch (e) { /* fall back to a window */ }
    }
    const opts = { url: VERIFY_URL + '?n=' + encodeURIComponent(nonce), type: 'popup', width: 392, height: 560, focused: true };
    try {
      const w = await chrome.windows.getLastFocused();
      if (w && w.width != null) {
        opts.left = Math.max(0, Math.round(w.left + (w.width - opts.width) / 2));
        opts.top = Math.max(0, Math.round(w.top + Math.min(90, Math.max(0, (w.height - opts.height) / 2))));
      }
    } catch (e) { /* the browser picks a place */ }
    return (await chrome.windows.create(opts)).id;
  },
  async focusWindow(id, req) {
    if (typeof id === 'string') {
      try { const r = await toPage(req, { type: 'gate-focus', nonce: id.slice(2) }); return !!(r && r.ok); } catch (e) { return false; }
    }
    try { await chrome.windows.update(id, { focused: true }); return true; } catch (e) { return false; }
  },
  // Deliver only to the exact page (document) that asked, in the top frame.
  push: (tabId, message, documentId) => chrome.tabs.sendMessage(tabId, message, documentId ? { documentId } : { frameId: 0 }),
});
chrome.windows.onRemoved.addListener(id => { gate.closed(id); });
const CONTENT_FILES = ['lib/match.js', 'content/content.js'];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function context(sender) {
  const ours = sender.id === chrome.runtime.id;
  const url = String(sender.url || '');
  // Wardkey's own pages: Chrome vouches for sender.id, and only extension pages have this scheme
  // (a page script has no way to message the extension at all).
  let own = false;
  try { own = new URL(url).protocol === 'chrome-extension:'; } catch (e) { /* not ours */ }
  // The popup, and the confirmation window (which lives in a tab of its own).
  const path = own ? new URL(url).pathname : '';
  const verifyPage = ours && own && path === '/popup/verify.html';
  const trusted = verifyPage || (ours && own && !sender.tab && path === '/popup/popup.html');
  // The site is taken from the frame that sent the message (set by Chrome, not the page).
  let host = '', secure = false;
  try {
    const u = new URL(url);
    host = u.hostname;
    secure = u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname));
  } catch (e) { /* none */ }
  const topFrame = !sender.frameId;
  return { trusted, verifyPage, host, secure: secure && topFrame, documentId: sender.documentId };
}

// Pages can ask for a screenshot read at most this often.
const lastScan = new Map();
function scanAllowed(tabId) {
  const t = Date.now(), prev = lastScan.get(tabId) || 0;
  if (t - prev < 800) return false;
  lastScan.set(tabId, t);
  return true;
}
chrome.tabs.onRemoved.addListener(id => lastScan.delete(id));

// Find an otpauth QR inside the given page rectangles of a screenshot.
async function readQr(dataUrl, rects, viewportWidth) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  let sawOther = false;
  for (const rect of rects.slice(0, 6)) {
    for (const pad of [10, 28]) {
      const c = LK.cropRect(rect, viewportWidth, bitmap.width, bitmap.height, pad);
      if (c.w < 40 || c.h < 40) continue;
      const canvas = new OffscreenCanvas(c.w, c.h);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
      const hit = jsQR(ctx.getImageData(0, 0, c.w, c.h).data, c.w, c.h, { inversionAttempts: 'attemptBoth' });
      if (hit && hit.data) {
        if (/^otpauth:/i.test(hit.data.trim())) return { uri: hit.data.trim() };
        sawOther = true;
        break;
      }
    }
  }
  return { error: sawOther ? 'no-otp' : 'no-qr' };
}

async function scan(msg, sender, ctx) {
  const status = await core.handle({ type: 'status' }, ctx);
  if (!status.exists) return { error: 'no-vault' };
  if (!sender.tab || !Array.isArray(msg.rects) || !msg.rects.length || !(msg.vw > 0 && msg.vw < 20000)) return { error: 'bad-request' };
  const rects = msg.rects.slice(0, 6).filter(r => r && [r.x, r.y, r.w, r.h].every(n => typeof n === 'number' && isFinite(n)));
  if (!rects.length) return { error: 'bad-request' };
  // The screenshot shows the tab in front, so only that tab may ask for it.
  if (!sender.tab.active) return { error: 'busy' };
  if (!scanAllowed(sender.tab.id)) return { error: 'busy' };
  let shot;
  try { shot = await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' }); }
  catch (e) { return { error: 'no-capture' }; }
  const found = await readQr(shot, rects, msg.vw);
  if (found.error) return found;
  return core.handle({ type: 'found', uri: found.uri }, ctx);
}

async function startSnip(tab) {
  if (!tab || !tab.id) return { error: 'no-tab' };
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'snip' });
  } catch (e) {
    // The page was open before Wardkey was installed: put the script in, then ask again.
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
      await chrome.tabs.sendMessage(tab.id, { type: 'snip' });
    } catch (e2) { return { error: 'blocked-page' }; }
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    const ctx = context(sender);
    if (!msg || typeof msg.type !== 'string') return { error: 'unknown' };
    // Messages from someone else's extension or a web page are never accepted.
    if (sender.id !== chrome.runtime.id) return { error: 'forbidden' };
    // Pages: only secure (https) top-level pages may ask for anything, so a code is never
    // handed to a page an attacker on the network could have changed.
    if (sender.tab && !ctx.trusted && !ctx.secure) return { error: 'insecure' };
    if (msg.type === 'scan') return scan(msg, sender, ctx);
    // The confirmation window and the popup's request for one.
    if (['verify-info', 'verify', 'verify-done', 'verify-close'].includes(msg.type)) {
      if (!ctx.verifyPage) return { error: 'forbidden' };
      // The panel inside a page asks to be taken down (done or cancelled).
      if (msg.type === 'verify-close') {
        const nonce = String(msg.nonce);
        await gate.closed('f:' + nonce);
        if (sender.tab) { try { await chrome.tabs.sendMessage(sender.tab.id, { type: 'gate-close', nonce }, { frameId: 0 }); } catch (e) { /* page gone */ } }
        return { ok: true };
      }
      if (msg.type === 'verify-info') return gate.info(String(msg.nonce));
      if (msg.type === 'verify-done') return gate.finish(String(msg.nonce));
      return gate.verify(String(msg.nonce), msg.auth);
    }
    if (msg.type === 'request-verify') {
      if (!ctx.trusted || msg.kind !== 'unlock') return { error: 'forbidden' };
      return gate.start({ kind: msg.kind }, null, '');
    }
    // From a page: fills and adds wait for the user at the confirmation window.
    if (sender.tab && !ctx.trusted) {
      if (['fill', 'accept', 'unlock-request'].includes(msg.type)) return gate.fromPage(msg, sender.tab.id, ctx.host, ctx.documentId);
    }
    if (msg.type === 'start-snip') {
      if (!ctx.trusted) return { error: 'forbidden' };
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return startSnip(tab);
    }
    return core.handle(msg, ctx);
  })().then(reply, e => reply({ error: String((e && e.message) || e) }));
  return true;
});

// Pages that were open before Wardkey was installed, reloaded or updated have no working
// page script. Put a fresh one in, so the user does not have to reload every tab.
async function refreshOpenTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'] }); } catch (e) { return; }
  for (const tab of tabs) {
    if (tab.id == null || tab.discarded) continue;
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES }).catch(() => { /* a page Chrome protects */ });
  }
}
chrome.runtime.onInstalled.addListener(refreshOpenTabs);

chrome.commands.onCommand.addListener((command, tab) => { if (command === 'snip') startSnip(tab); });

// Auto-lock also runs while nothing is asking for codes.
// Lock when the computer locks or sleeps.
try {
  chrome.idle.onStateChanged.addListener(state => { if (state === 'locked') core.handle({ type: 'lock' }, {}); });
} catch (e) { /* no idle API */ }

chrome.alarms.create('autolock', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'autolock') core.handle({ type: 'tick' }, {}); });
