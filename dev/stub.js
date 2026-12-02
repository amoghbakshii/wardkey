// Dev only. A stand-in for the chrome.* APIs so the real popup, confirmation window and
// page script can be looked at in an ordinary browser tab. Not part of the extension.
// The confirmation "window" is drawn as an overlay with an iframe inside.
(function () {
  const top = window.parent !== window ? window.parent : window;
  if (!top.__lkShared) {
    const mem = () => { const m = new Map(); return { get: async k => m.get(k), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); }, remove: async k => { m.delete(k); } }; };
    const local = mem(), session = mem();
    const core = top.LK.createCore({ local, session, iterations: 1000 });
    const shared = { session, core, listeners: [], qrUri: null, frames: {}, nextWin: 1 };
    const tellPage = message => shared.listeners.forEach(fn => fn(message, {}, () => {}));
    shared.closeFrame = id => {
      const f = shared.frames[id];
      if (!f) return;
      delete shared.frames[id];
      f.remove();
      shared.gate.closed(id);
    };
    shared.gate = top.LK.createGate({
      core, session,
      async openWindow(nonce, req) {
        // Like the worker: inside the page first, a window only when there is no page.
        if (req && req.tabId != null) { tellPage({ type: 'gate-open', nonce }); return 'f:' + nonce; }
        const id = shared.nextWin++;
        const html = (await (await fetch('/extension/popup/verify.html')).text())
          .replace('<head>', '<head><base href="/extension/popup/"><script>window.__nonce=' + JSON.stringify(nonce) + ';window.__winId=' + id + '<\/script><script src="/dev/stub.js"><\/script>');
        const wrap = top.document.createElement('div');
        wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(10,14,30,.45);display:grid;place-items:center';
        const frame = top.document.createElement('iframe');
        frame.title = 'Wardkey confirmation window';
        frame.style.cssText = 'width:392px;height:560px;border:1px solid #2d3964;border-radius:10px;background:#121930;box-shadow:0 40px 80px rgba(0,0,0,.5)';
        frame.srcdoc = html;
        wrap.appendChild(frame);
        top.document.body.appendChild(wrap);
        shared.frames[id] = wrap;
        return id;
      },
      async focusWindow(id) { return typeof id === 'string' ? true : !!shared.frames[id]; },
      async push(tabId, message) { tellPage(message); },
    });
    top.__lkShared = shared;
  }
  const shared = top.__lkShared;
  const inFrame = window.parent !== window;
  async function route(msg) {
    const host = top.__lkHost || 'fjordbank.example';
    if (msg.type === 'scan') {
      // No screenshots here: answer as if the QR on the harness page had been read,
      // but only when the box actually covers it.
      const q = top.document.querySelector('#qr').getBoundingClientRect();
      const hit = msg.rects.some(r => r.x <= q.left + 8 && r.y <= q.top + 8 && r.x + r.w >= q.right - 8 && r.y + r.h >= q.bottom - 8);
      return hit ? shared.core.handle({ type: 'found', uri: shared.qrUri }, { trusted: false, host }) : { error: 'no-qr' };
    }
    if (msg.type === 'start-snip') { shared.listeners.forEach(fn => fn({ type: 'snip' }, {}, () => {})); return { ok: true }; }
    if (msg.type === 'verify-info') return shared.gate.info(msg.nonce);
    if (msg.type === 'verify') return shared.gate.verify(msg.nonce, msg.auth);
    if (msg.type === 'verify-done') return shared.gate.finish(msg.nonce);
    if (msg.type === 'verify-close') {
      if (window.__winId) { shared.closeFrame(window.__winId); return { ok: true }; }
      await shared.gate.closed('f:' + msg.nonce);
      shared.listeners.forEach(fn => fn({ type: 'gate-close', nonce: msg.nonce }, {}, () => {}));
      return { ok: true };
    }
    if (msg.type === 'request-verify') return shared.gate.start({ kind: msg.kind }, null, '');
    if (!inFrame && ['fill', 'accept', 'unlock-request'].includes(msg.type)) return shared.gate.fromPage(msg, 1, host);
    return shared.core.handle(msg, { trusted: inFrame, host });
  }
  window.chrome = {
    runtime: {
      id: 'dev',
      lastError: null,
      getURL: p => '/extension/' + p,
      sendMessage: (msg, cb) => { route(msg).then(r => cb && cb(r), e => cb && cb({ error: String(e.message || e) })); },
      onMessage: { addListener: fn => shared.listeners.push(fn) },
    },
    windows: {
      getCurrent: cb => cb({ id: window.__winId }),
      remove: id => { shared.closeFrame(id); },
    },
    tabs: { create: () => {} },
  };
  // Testing only: set __fakeSensor on the harness to stand in for a slow system prompt.
  // 'wait' never answers (until called off); 'cancel' answers as a cancelled prompt.
  if (inFrame && top.__fakeSensor && navigator.credentials) {
    navigator.credentials.get = opts => new Promise((_, reject) => {
      const stop = name => reject(Object.assign(new Error(name), { name }));
      if (opts.signal) opts.signal.addEventListener('abort', () => stop('AbortError'));
      if (top.__fakeSensor === 'cancel') setTimeout(() => stop('NotAllowedError'), 600);
    });
  }
  // Store screenshots only (dev/shots.html): show a few PIN digits already typed.
  if (inFrame && /verify\.html$/.test(location.pathname) && top.__shotPin) {
    setTimeout(() => { const i = document.querySelector('.pin-in'); if (i) { i.value = top.__shotPin; i.dispatchEvent(new Event('input')); } }, 700);
  }
})();
