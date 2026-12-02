// The confirmation gate: a page asks, a window opens, the action runs only after the user passes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCore } = require('../extension/lib/core.js');
const { createGate } = require('../extension/lib/gate.js');
const { totp } = require('../extension/lib/totp.js');
const { toB64, randomBytes } = require('../extension/lib/vault.js');

function store() {
  const m = new Map();
  return {
    get: async k => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    set: async (k, v) => { m.set(k, structuredClone(v)); },
    remove: async k => { m.delete(k); },
  };
}
const PASSWORD = 'correct horse battery';
const PIN = '482913';
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const SEED = 'otpauth://totp/Fjord%20Bank:maya?secret=' + SECRET + '&issuer=Fjord%20Bank';
const NEW = 'otpauth://totp/Quill:maya?secret=ONSWG4TFOQYTEMZUONSWG4TFOQYTEMZU&issuer=Quill';
const HOST = 'login.fjordbank.example';

async function setup() {
  const clock = { t: Date.UTC(2026, 10, 15, 12, 0, 0) };
  const local = store(), session = store();
  const core = createCore({ local, session, now: () => clock.t, iterations: 1000 });
  const T = { trusted: true, host: '' };
  await core.handle({ type: 'create', password: PASSWORD }, T);
  await core.handle({ type: 'add', uri: SEED }, T);
  await core.handle({ type: 'set-pin', pin: PIN }, T);
  await core.handle({ type: 'settings', confirm: true }, T); // the stricter choice; default is off
  const pushed = [], windows = [];
  const gate = createGate({
    core, session, now: () => clock.t,
    openWindow: async nonce => { windows.push(nonce); return windows.length; },
    focusWindow: async id => id <= windows.length && !closedIds.has(id),
    push: async (tabId, message) => { pushed.push({ tabId, message }); },
  });
  const closedIds = new Set();
  const list = (await core.handle({ type: 'list' }, T)).accounts;
  await core.handle({ type: 'rename', id: list[0].id, issuer: list[0].issuer, label: list[0].label, websites: HOST }, T);
  return { clock, core, gate, T, pushed, windows, closedIds, id: list[0].id };
}
const lock = t => t.core.handle({ type: 'lock' }, t.T);
const unlockedFill = t => t.gate.fromPage({ type: 'fill', id: t.id, show: { issuer: 'Fjord Bank', label: 'maya' } }, 7, HOST);

test('a fill is held until the PIN is entered, then the code goes to that tab', async () => {
  const t = await setup();
  await lock(t);
  const r = await unlockedFill(t);
  assert.deepEqual(r, { pending: true });
  assert.equal(t.windows.length, 1);
  assert.equal(t.pushed.length, 0, 'nothing is released yet');

  const nonce = t.windows[0];
  const info = await t.gate.info(nonce);
  assert.deepEqual([info.kind, info.host, info.pin, info.left], ['fill', HOST, true, 5]);
  assert.equal(info.show.issuer, 'Fjord Bank', 'the name comes from the saved list, even while locked');

  assert.equal((await t.gate.verify(nonce, { method: 'pin', pin: '000111' })).error, 'wrong-pin');
  assert.equal(t.pushed.length, 0, 'a wrong PIN releases nothing');
  assert.equal((await t.gate.verify(nonce, { method: 'pin', pin: PIN })).ok, true);

  assert.equal(t.pushed.length, 1);
  const { tabId, message } = t.pushed[0];
  assert.equal(tabId, 7);
  assert.equal(message.type, 'gate-result');
  assert.equal(message.action, 'fill');
  assert.equal(message.result.code, await totp({ secret: SECRET }, t.clock.t));
  assert.equal((await t.gate.verify(nonce, { method: 'pin', pin: PIN })).error, 'expired', 'a request is used once');
});

test('already unlocked still asks, and a fresh confirmation lets exactly one fill through', async () => {
  const t = await setup();
  assert.deepEqual(await unlockedFill(t), { pending: true });
  // The window names the account from the vault, not the made-up name the page sent.
  const spoof = await t.gate.fromPage({ type: 'fill', id: t.id, show: { issuer: 'Harmless Forum' } }, 9, 'evil.example');
  assert.deepEqual(spoof, { pending: true });
  assert.equal((await t.gate.info(t.windows[1])).show.issuer, 'Fjord Bank');
  await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN });
  assert.equal(t.pushed[0].message.result.code.length, 6);
  t.clock.t += 1000;
  assert.deepEqual(await unlockedFill(t), { pending: true }, 'the next fill asks again');
});

test('the master password works in the same window', async () => {
  const t = await setup();
  await lock(t);
  await unlockedFill(t);
  assert.equal((await t.gate.verify(t.windows[0], { method: 'password', password: 'nope nope nope' })).error, 'wrong-password');
  assert.equal((await t.gate.verify(t.windows[0], { method: 'password', password: PASSWORD })).ok, true);
  assert.equal(t.pushed[0].message.result.code.length, 6);
});

test('after five wrong PINs the window is told to ask for the master password', async () => {
  const t = await setup();
  await lock(t);
  await unlockedFill(t);
  const n = t.windows[0];
  for (let i = 0; i < 4; i++) assert.equal((await t.gate.verify(n, { method: 'pin', pin: '111000' })).error, 'wrong-pin');
  assert.equal((await t.gate.verify(n, { method: 'pin', pin: '111000' })).error, 'pin-locked');
  assert.equal((await t.gate.info(n)).pin, false);
  assert.equal(t.pushed.length, 0);
});

test('the fingerprint path releases the fill, a wrong sensor secret does not', async () => {
  const t = await setup();
  const secret = randomBytes(32);
  await t.core.handle({ type: 'bio-enroll', id: 'c', salt: 's', wrapKey: toB64(secret) }, t.T);
  await lock(t);
  await unlockedFill(t);
  const n = t.windows[0];
  assert.equal((await t.gate.verify(n, { method: 'bio', wrapKey: toB64(randomBytes(32)) })).error, 'wrong-key');
  assert.equal(t.pushed.length, 0);
  assert.equal((await t.gate.verify(n, { method: 'bio', wrapKey: toB64(secret) })).ok, true);
  assert.equal(t.pushed[0].message.result.code.length, 6);
});

test('closing the window cancels the request and tells the tab', async () => {
  const t = await setup();
  await lock(t);
  await unlockedFill(t);
  await t.gate.closed(1);
  assert.deepEqual(t.pushed, [{ tabId: 7, message: { type: 'gate-cancelled' } }]);
  assert.equal((await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN })).error, 'expired');
});

test('asking twice from one tab reuses the open window', async () => {
  const t = await setup();
  await lock(t);
  await unlockedFill(t);
  await unlockedFill(t);
  assert.equal(t.windows.length, 1);
  // A different tab gets its own window.
  await t.gate.fromPage({ type: 'fill', id: t.id }, 8, HOST);
  assert.equal(t.windows.length, 2);
});

test('requests expire after two minutes', async () => {
  const t = await setup();
  await lock(t);
  await unlockedFill(t);
  t.clock.t += 3 * 60000;
  assert.equal((await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN })).error, 'expired');
});

test('adding an account from a page is held the same way', async () => {
  const t = await setup();
  const found = await t.gate.fromPage({ type: 'found', uri: NEW }, 7, 'quill.example');
  assert.ok(found.token);
  await lock(t);
  assert.deepEqual(await t.gate.fromPage({ type: 'accept', token: found.token }, 7, 'quill.example'), { pending: true });
  const info = await t.gate.info(t.windows[0]);
  assert.deepEqual([info.kind, info.show.issuer], ['accept', 'Quill']);
  assert.equal((await t.core.handle({ type: 'list' }, { trusted: false })).error, 'forbidden');
  await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN });
  const m = t.pushed[0].message;
  assert.deepEqual([m.action, m.result.ok, m.result.account.issuer], ['accept', true, 'Quill']);
  assert.equal((await t.core.handle({ type: 'list' }, t.T)).accounts.length, 2);
});

test('a locked chip click unlocks and fills in one go when one account matches', async () => {
  const t = await setup();
  await lock(t);
  assert.deepEqual(await t.gate.fromPage({ type: 'unlock-request' }, 7, HOST), { pending: true });
  assert.equal((await t.gate.info(t.windows[0])).kind, 'unlock-fill');
  await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN });
  assert.equal(t.pushed[0].message.action, 'fill');
  assert.equal(t.pushed[0].message.result.code, await totp({ secret: SECRET }, t.clock.t));
});

test('unlock-and-fill falls back to a plain unlock when no single account matches', async () => {
  const t = await setup();
  await lock(t);
  await t.gate.fromPage({ type: 'unlock-request' }, 7, 'unrelated.example');
  await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN });
  assert.deepEqual(t.pushed[0].message, { type: 'gate-result', action: 'unlock' });
});

test('popup-side requests (unlock, enrol) have no tab to answer', async () => {
  const t = await setup();
  await lock(t);
  assert.deepEqual(await t.gate.start({ kind: 'unlock' }, null, ''), { pending: true });
  assert.equal((await t.gate.info(t.windows[0])).kind, 'unlock');
  await t.gate.verify(t.windows[0], { method: 'pin', pin: PIN });
  assert.equal(t.pushed.length, 0);
  assert.equal((await t.core.handle({ type: 'status' }, t.T)).locked, false);
});

test('a window that cannot open fails cleanly', async () => {
  const t = await setup();
  const broken = createGate({ core: t.core, session: store(), openWindow: async () => { throw new Error('no'); }, focusWindow: async () => false, push: async () => {} });
  await lock(t);
  assert.deepEqual(await broken.fromPage({ type: 'fill', id: t.id }, 1, HOST), { error: 'no-window' });
});

test('with confirmation off, an unlocked vault fills straight away', async () => {
  const t = await setup();
  await t.core.handle({ type: 'settings', confirm: false }, t.T);
  const r = await unlockedFill(t);
  assert.equal(r.code.length, 6);
  assert.equal(t.windows.length, 0);
  // Locked is still locked: it asks even with confirmation off.
  await lock(t);
  assert.deepEqual(await unlockedFill(t), { pending: true });
});

test('the prompt is opened for the exact page that asked, and closing it cancels', async () => {
  const t = await setup();
  const seen = [], pushed = [];
  const gate = createGate({
    core: t.core, session: store(),
    openWindow: async (nonce, req) => { seen.push({ nonce, req }); return 'f:' + nonce; },
    focusWindow: async () => true,
    push: async (tabId, message, documentId) => { pushed.push({ tabId, message, documentId }); },
  });
  await lock(t);
  assert.deepEqual(await gate.fromPage({ type: 'fill', id: t.id }, 7, HOST, 'doc-1'), { pending: true });
  const { nonce, req } = seen[0];
  assert.deepEqual([req.tabId, req.documentId, req.host], [7, 'doc-1', HOST]);
  await gate.closed('f:missing');
  assert.equal(pushed.length, 0, 'an unknown panel closes nothing');
  await gate.closed('f:' + nonce);
  assert.deepEqual(pushed, [{ tabId: 7, message: { type: 'gate-cancelled' }, documentId: 'doc-1' }]);
  assert.equal((await gate.verify(nonce, { method: 'pin', pin: PIN })).error, 'expired');
});

test('a doctored name list releases nothing, and a new website is announced', async () => {
  const t = await setup();
  const sent = [];
  const local = store(), session = store();
  const core = createCore({ local, session, now: () => t.clock.t, iterations: 1000 });
  const T = t.T;
  await core.handle({ type: 'create', password: PASSWORD }, T);
  const { account } = await core.handle({ type: 'add', uri: SEED }, T);
  await core.handle({ type: 'lock' }, T);
  const index = await local.get('index'); index[0].issuer = 'Forum'; await local.set('index', index);
  const gate = createGate({ core, session, now: () => t.clock.t, openWindow: async n => { sent.push(n); return 1; }, focusWindow: async () => true, push: async (id, m) => sent.push(m) });
  await gate.fromPage({ type: 'fill', id: account.id, link: true }, 1, 'forum.example');
  assert.equal((await gate.info(sent[0])).saves, true);
  await gate.verify(sent[0], { method: 'password', password: PASSWORD });
  assert.deepEqual(sent[1].result, { error: 'changed' });
});
