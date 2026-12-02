// The confirmation gate. When a page asks to fill a code or add an account and the vault
// needs the user's PIN, fingerprint or face first, the page is told "pending", a small
// confirmation window opens, and the action runs only once the user passes it there.
// The page never takes part: it cannot see, answer or skip the window.
// Windows and tab messaging are passed in, so this runs in the worker, the tests and the harness.
(function (root) {
  const L = typeof module !== 'undefined' && module.exports
    ? Object.assign({}, require('./vault.js'))
    : root.LK;

  const TTL_MS = 2 * 60 * 1000;
  const TRUSTED = { trusted: true, host: '' };

  // env: { core, session, openWindow(nonce) -> id, focusWindow(id) -> bool, push(tabId, message), now? }
  function createGate(env) {
    const core = env.core, session = env.session;
    const now = env.now || (() => Date.now());

    async function load() {
      const all = (await session.get('verify')) || {};
      for (const n of Object.keys(all)) if (now() - all[n].at > TTL_MS) delete all[n];
      return all;
    }
    const save = all => session.set('verify', all);
    // Answers go to the exact page that asked: if the tab has moved on to another page since,
    // the code is not delivered (env.push is given the document id to check against).
    const send = async (req, message) => { if (req.tabId == null) return; try { await env.push(req.tabId, message, req.documentId); } catch (e) { /* page is gone */ } };

    // kind: 'action' (a fill or add from a page), 'unlock-fill' (page needs the vault open),
    // 'unlock' and 'enroll-bio' (asked for from the popup).
    // One change to the request list at a time.
    let queue = Promise.resolve();
    const inTurn = fn => (...args) => { const r = queue.then(() => fn(...args)); queue = r.catch(() => {}); return r; };

    async function startNow(req, tabId, host, documentId) {
      const all = await load();
      for (const n of Object.keys(all)) {
        const r = all[n];
        if (r.tabId === tabId && r.kind === req.kind && r.windowId != null) {
          if (await env.focusWindow(r.windowId, r)) return { pending: true };
          delete all[n];
        }
      }
      const nonce = L.toB64(L.randomBytes(12)).replace(/[+/=]/g, 'x');
      // A page asking again and again must not flood the screen with windows.
      const recent = Object.values(all).filter(r => r.tabId === tabId && now() - r.at < 3000).length;
      if (tabId != null && recent >= 2) return { error: 'busy' };
      all[nonce] = { at: now(), kind: req.kind, msg: req.msg || null, tabId, documentId: documentId || null, host: host || '', windowId: null };
      await save(all);
      let windowId;
      try { windowId = await env.openWindow(nonce, all[nonce]); }
      catch (e) { delete all[nonce]; await save(all); return { error: 'no-window' }; }
      const fresh = await load();
      if (fresh[nonce]) { fresh[nonce].windowId = windowId; await save(fresh); }
      return { pending: true };
    }

    // Messages a page sends. Fills and adds are held until the user has been checked.
    async function fromPage(msg, tabId, host, documentId) {
      const ctx = { trusted: false, host };
      if (msg.type === 'fill' || msg.type === 'accept') {
        // Keep only the fields the action needs; nothing else from the page is stored.
        const clean = msg.type === 'fill' ? { type: 'fill', id: String(msg.id || ''), link: !!msg.link } : { type: 'accept', token: String(msg.token || ''), name: msg.name ? String(msg.name).slice(0, 80) : '' };
        const r = await core.handle(clean, ctx);
        if (r.error === 'locked' || r.error === 'needs-verify') return start({ kind: 'action', msg: clean }, tabId, host, documentId);
        return r;
      }
      if (msg.type === 'unlock-request') return start({ kind: 'unlock-fill' }, tabId, host, documentId);
      return core.handle(msg, ctx);
    }

    // What the confirmation window shows. Only display text: nothing secret.
    async function info(nonce) {
      const all = await load();
      const r = all[nonce];
      if (!r) return { error: 'expired' };
      const st = await core.handle({ type: 'status' }, TRUSTED);
      let kind = r.kind, show = null;
      if (r.kind === 'action') {
        kind = r.msg.type;
        // The name shown comes from the vault, never from the page, so a page cannot dress up
        // one account as another.
        if (kind === 'fill') {
          const c = await core.handle({ type: 'choices' }, TRUSTED);
          const a = (c.accounts || []).find(x => x.id === r.msg.id);
          if (a) show = { issuer: a.issuer, label: a.label };
        }
        if (kind === 'accept') {
          const p = ((await session.get('pending')) || {})[r.msg.token];
          if (p) show = { issuer: r.msg.name || p.fields.issuer, label: p.fields.label };
        }
      }
      // Remember what the prompt showed, to check it against the vault once it is open.
      if (kind === 'fill' && show) { r.shown = show; await save(all); }
      const saves = kind === 'fill' && r.msg.link ? !!(await core.handle({ type: 'would-save', id: r.msg.id, host: r.host }, TRUSTED)).saves : false;
      return { kind, host: r.host, show, saves, pin: st.pin, pinSaved: st.pinSaved, bio: st.bio, left: st.left, locked: st.locked };
    }

    async function complete(req) {
      if (req.kind === 'action') {
        // The names listed while locked are stored unprotected. If what the prompt showed is
        // not what the vault holds, nothing is released.
        if (req.shown) {
          const c = await core.handle({ type: 'choices' }, TRUSTED);
          const a = (c.accounts || []).find(x => x.id === req.msg.id);
          if (!a || a.issuer !== req.shown.issuer || a.label !== req.shown.label) {
            await send(req, { type: 'gate-result', action: req.msg.type, result: { error: 'changed' } });
            return;
          }
        }
        const result = await core.handle(req.msg, { trusted: false, confirmed: true, host: req.host });
        await send(req, { type: 'gate-result', action: req.msg.type, result });
      } else if (req.kind === 'unlock-fill') {
        const m = await core.handle({ type: 'match' }, { trusted: false, host: req.host });
        if (m.matches && m.matches.length === 1) {
          const result = await core.handle({ type: 'fill', id: m.matches[0].id }, { trusted: false, confirmed: true, host: req.host });
          await send(req, { type: 'gate-result', action: 'fill', result });
        } else await send(req, { type: 'gate-result', action: 'unlock' });
      }
    }

    // The user answers with a PIN, a device-sensor secret, or the master password.
    async function verify(nonce, auth) {
      const all = await load();
      const req = all[nonce];
      if (!req) return { error: 'expired' };
      auth = auth || {};
      let r;
      if (auth.method === 'pin') r = await core.handle({ type: 'unlock-pin', pin: auth.pin }, TRUSTED);
      else if (auth.method === 'bio') r = await core.handle({ type: 'unlock-bio', wrapKey: auth.wrapKey }, TRUSTED);
      else if (auth.method === 'password') r = await core.handle({ type: 'unlock', password: auth.password }, TRUSTED);
      else return { error: 'bad-method' };
      if (r.error) return r;
      delete all[nonce];
      await save(all);
      await complete(req);
      return { ok: true };
    }

    async function finish(nonce) {
      const all = await load();
      if (all[nonce]) { delete all[nonce]; await save(all); }
      return { ok: true };
    }

    // The window was closed without passing.
    async function closed(windowId) {
      const all = await load();
      for (const n of Object.keys(all)) {
        if (all[n].windowId === windowId) {
          const r = all[n];
          delete all[n];
          await save(all);
          await send(r, { type: 'gate-cancelled' });
        }
      }
    }

    const start = inTurn(startNow);
    return { start, fromPage, info, verify: inTurn(verify), finish: inTurn(finish), closed: inTurn(closed) };
  }

  const api = { createGate };
  root.LK = Object.assign(root.LK || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
