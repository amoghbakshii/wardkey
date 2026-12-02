// The PIN and fingerprint paths into the vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCore } = require('../extension/lib/core.js');
const { totp } = require('../extension/lib/totp.js');
const { toB64, randomBytes } = require('../extension/lib/vault.js');

function store() {
  const m = new Map();
  return {
    get: async k => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    set: async (k, v) => { m.set(k, structuredClone(v)); },
    remove: async k => { m.delete(k); },
    raw: m,
  };
}
function setup() {
  const clock = { t: Date.UTC(2026, 10, 15, 12, 0, 0) };
  const local = store(), session = store();
  const core = createCore({ local, session, now: () => clock.t, iterations: 1000 });
  const popup = m => core.handle(m, { trusted: true, host: '' });
  const page = (m, host) => core.handle(m, { trusted: false, host });
  return { clock, local, session, core, popup, page };
}
const PASSWORD = 'correct horse battery';
const fresh = (popup, pin = '482913') => popup({ type: 'reauth', pin });
const SEED = 'otpauth://totp/Fjord%20Bank:maya?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Fjord%20Bank';

async function vaultWithPin(pin = '482913') {
  const t = setup();
  await t.popup({ type: 'create', password: PASSWORD });
  await t.popup({ type: 'settings', confirm: true });
  await t.popup({ type: 'add', uri: SEED });
  assert.equal((await t.popup({ type: 'set-pin', pin })).ok, true);
  await t.popup({ type: 'lock' });
  return t;
}

test('a PIN unlocks the vault, and the codes are still right', async () => {
  const { popup, clock } = await vaultWithPin();
  assert.deepEqual(await popup({ type: 'status' }), { exists: true, locked: true, autolock: 5, confirm: true, pin: true, bio: false, left: 5, pinSaved: true, upgrade: false });
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).ok, true);
  const list = await popup({ type: 'list' });
  assert.equal(list.accounts[0].code, await totp({ secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }, clock.t));
});

test('only six digits are accepted, and obvious ones are refused', async () => {
  const t = setup();
  await t.popup({ type: 'create', password: PASSWORD });
  for (const bad of ['12345', '1234567', 'abcdef', '12 456', '']) assert.equal((await t.popup({ type: 'set-pin', pin: bad })).error, 'bad-pin', bad);
  for (const weak of ['000000', '111111', '123456', '654321', '234567']) assert.equal((await t.popup({ type: 'set-pin', pin: weak })).error, 'simple-pin', weak);
  assert.equal((await t.popup({ type: 'set-pin', pin: '135790' })).ok, true);
  await t.popup({ type: 'lock' });
  assert.equal((await t.popup({ type: 'set-pin', pin: '482913' })).error, 'locked', 'a PIN cannot be set while locked');
});

test('the PIN is not stored in a form that gives it away', async () => {
  const { local } = await vaultWithPin('482913');
  const disk = JSON.stringify([...local.raw.entries()]);
  assert.ok(!disk.includes('482913'));
  assert.ok(!disk.includes('GEZDGNBV'));
  // Nothing on disk can be opened with a PIN: the PIN's copy of the vault key is memory only.
  assert.equal(local.raw.has('quick'), false);
  assert.deepEqual(Object.keys(local.raw.get('pinseal')).sort(), ['ct', 'iv']);
});

test('five wrong PINs wipe it, and the master password still works', async () => {
  const { popup } = await vaultWithPin();
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(await popup({ type: 'unlock-pin', pin: '000111' }));
  assert.deepEqual(seen.map(r => r.left), [4, 3, 2, 1]);
  assert.ok(seen.every(r => r.error === 'wrong-pin'));
  // The right PIN is still accepted before the limit, and resets the count.
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).ok, true);
  await popup({ type: 'lock' });
  assert.equal((await popup({ type: 'status' })).left, 5);

  for (let i = 0; i < 4; i++) await popup({ type: 'unlock-pin', pin: '999000' });
  assert.equal((await popup({ type: 'unlock-pin', pin: '999000' })).error, 'pin-locked');
  assert.equal((await popup({ type: 'status' })).pin, false);
  // Once wiped, even the right PIN is gone.
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).error, 'no-pin');
  const back = await popup({ type: 'unlock', password: PASSWORD });
  assert.equal(back.ok, true);
  assert.equal(back.pin, false, 'the popup is told to offer a new PIN');
  assert.equal((await popup({ type: 'list' })).accounts.length, 1, 'nothing in the vault was lost');
});

test('each try is counted before it is checked', async () => {
  const { popup, session } = await vaultWithPin();
  await popup({ type: 'unlock-pin', pin: '111000' });
  await popup({ type: 'unlock-pin', pin: '111000' });
  assert.equal(session.raw.get('quick').tries, 2);
});

test('the PIN unlocks again after auto-lock', async () => {
  const { popup, clock } = await vaultWithPin();
  await popup({ type: 'unlock-pin', pin: '482913' });
  clock.t += 10 * 60000;
  assert.equal((await popup({ type: 'status' })).locked, true);
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).ok, true);
  assert.equal((await popup({ type: 'status' })).locked, false);
});

test('a page cannot try PINs', async () => {
  const { page, popup } = await vaultWithPin();
  assert.equal((await page({ type: 'unlock-pin', pin: '482913' }, 'evil.example')).error, 'forbidden');
  assert.equal((await popup({ type: 'status' })).left, 5, 'and it does not use up the tries');
});

test('fingerprint or face: the sensor secret opens the vault, anything else does not', async () => {
  const { popup } = await vaultWithPin();
  await fresh(popup);
  const sensorSecret = randomBytes(32);
  assert.equal((await popup({ type: 'bio-enroll', id: 'cred1', salt: 'c2FsdA==', wrapKey: toB64(sensorSecret) })).ok, true);
  assert.deepEqual(await popup({ type: 'bio-info' }), { id: 'cred1', salt: 'c2FsdA==' });
  await popup({ type: 'lock' });
  assert.equal((await popup({ type: 'status' })).bio, true);

  assert.equal((await popup({ type: 'unlock-bio', wrapKey: toB64(randomBytes(32)) })).error, 'wrong-key');
  assert.equal((await popup({ type: 'unlock-bio', wrapKey: 'not base64!' })).error, 'wrong-key');
  assert.equal((await popup({ type: 'status' })).locked, true);
  assert.equal((await popup({ type: 'unlock-bio', wrapKey: toB64(sensorSecret) })).ok, true);
  assert.equal((await popup({ type: 'list' })).accounts.length, 1);
});

test('fingerprint enrolment needs an unlocked vault and a proper key, and can be removed', async () => {
  const { popup } = await vaultWithPin();
  assert.equal((await popup({ type: 'bio-enroll', id: 'c', salt: 's', wrapKey: toB64(randomBytes(32)) })).error, 'locked');
  await fresh(popup);
  assert.equal((await popup({ type: 'bio-enroll', id: 'c', salt: 's', wrapKey: toB64(randomBytes(8)) })).error, 'bad-key');
  assert.equal((await popup({ type: 'bio-enroll', id: 'c', salt: 's', wrapKey: toB64(randomBytes(32)) })).ok, true);
  assert.equal((await popup({ type: 'bio-remove' })).ok, true);
  assert.equal((await popup({ type: 'status' })).bio, false);
  assert.equal((await popup({ type: 'unlock-bio', wrapKey: toB64(randomBytes(32)) })).error, 'no-bio');
});

test('wiping the PIN leaves the fingerprint working', async () => {
  const { popup } = await vaultWithPin();
  await fresh(popup);
  const secret = randomBytes(32);
  await popup({ type: 'bio-enroll', id: 'c', salt: 's', wrapKey: toB64(secret) });
  await popup({ type: 'lock' });
  for (let i = 0; i < 5; i++) await popup({ type: 'unlock-pin', pin: '000111' });
  assert.equal((await popup({ type: 'status' })).pin, false);
  assert.equal((await popup({ type: 'unlock-bio', wrapKey: toB64(secret) })).ok, true);
});

test('changing the PIN replaces the old one', async () => {
  const { popup } = await vaultWithPin('482913');
  await fresh(popup);
  assert.equal((await popup({ type: 'set-pin', pin: '135790' })).ok, true);
  await popup({ type: 'lock' });
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).error, 'wrong-pin');
  assert.equal((await popup({ type: 'unlock-pin', pin: '135790' })).ok, true);
});

test('with confirmation on, a page gets no digits and no fill unless the gate confirmed it', async () => {
  const { popup, page, clock } = await vaultWithPin();
  await fresh(popup);
  const id = (await popup({ type: 'list' })).accounts[0].id;
  await popup({ type: 'rename', id, issuer: 'Fjord Bank', label: 'maya', websites: 'fjordbank.example' });
  const m = await page({ type: 'match' }, 'fjordbank.example');
  assert.equal(m.confirm, true);
  assert.equal(m.matches[0].code, undefined);

  // Unlocking the popup does not count as confirming a page's fill.
  assert.equal((await page({ type: 'fill', id }, 'fjordbank.example')).error, 'needs-verify');
  // A message cannot claim to be confirmed: only the gate's own context can.
  assert.equal((await page({ type: 'fill', id, confirmed: true }, 'fjordbank.example')).error, 'needs-verify');
  assert.equal((await page({ type: 'fill', id }, 'fjordbank.example')).error, 'needs-verify');
  assert.equal((await page({ type: 'accept', token: 'x' }, 'fjordbank.example')).error, 'needs-verify');

  // Turning confirmation off brings the digits back and lets fills through.
  await popup({ type: 'settings', confirm: false });
  assert.equal(typeof (await page({ type: 'match' }, 'fjordbank.example')).matches[0].code, 'string');
  assert.equal(typeof (await page({ type: 'fill', id }, 'fjordbank.example')).code, 'string');
});

test('switching the sensor off and on keeps the same passkey', async () => {
  const { popup } = await vaultWithPin();
  await fresh(popup);
  const wrapKey = toB64(randomBytes(32));
  await popup({ type: 'bio-enroll', id: 'cred1', salt: 'salt1', wrapKey });
  await popup({ type: 'bio-remove' });
  assert.equal((await popup({ type: 'status' })).bio, false);
  assert.deepEqual(await popup({ type: 'bio-cred' }), { id: 'cred1', salt: 'salt1' });
});

// A restarted browser: memory is gone, the disk stays.
const restart = session => session.raw.clear();

test('after Chrome restarts the master password is needed once, then the same PIN works', async () => {
  const { popup, session, local } = await vaultWithPin();
  restart(session);
  const st = await popup({ type: 'status' });
  assert.deepEqual([st.pin, st.pinSaved], [false, true]);
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).error, 'no-pin');
  assert.equal((await popup({ type: 'unlock', password: PASSWORD })).pin, true);
  await popup({ type: 'lock' });
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).ok, true);
  assert.equal(local.raw.has('quick'), false);
});

test('five wrong PINs remove it for good', async () => {
  const { popup, session } = await vaultWithPin();
  for (let i = 0; i < 5; i++) await popup({ type: 'unlock-pin', pin: '000111' });
  restart(session);
  await popup({ type: 'unlock', password: PASSWORD });
  assert.equal((await popup({ type: 'status' })).pin, false);
});

test('parallel guesses cannot get past the limit, and parallel saves all land', async () => {
  const { popup } = await vaultWithPin('000347');
  const rs = await Promise.all(Array.from({ length: 400 }, (_, i) => popup({ type: 'unlock-pin', pin: String(i).padStart(6, '0') })));
  assert.equal(rs.filter(r => r.ok).length, 0);
  await popup({ type: 'unlock', password: PASSWORD });
  await Promise.all(['JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU', 'ONSWG4TFOQYTEMZUONSWG4TFOQYTEMZU'].map(secret => popup({ type: 'add', issuer: 'X', secret })));
  assert.equal((await popup({ type: 'list' })).accounts.length, 4);
});

test('an older vault keeps its PIN until the master password is proven, then moves it off disk', async () => {
  const { popup, session, local } = await vaultWithPin();
  // As 1.1.0 left it: the PIN copy on disk, nothing sealed.
  local.raw.set('quick', session.raw.get('quick')); local.raw.delete('pinseal'); restart(session);
  assert.equal((await popup({ type: 'status' })).upgrade, true);
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).ok, true, 'nobody is locked out by updating');
  assert.equal(local.raw.has('quick'), true);
  assert.equal((await popup({ type: 'set-pin', pin: '135790' })).error, 'need-password');
  assert.equal((await popup({ type: 'unlock', password: PASSWORD })).pin, false, 'asked to set the PIN again');
  assert.equal(local.raw.has('quick'), false);
  assert.equal((await popup({ type: 'list' })).accounts.length, 1);
});

test('sensitive changes need a fresh PIN or password', async () => {
  const { popup, clock } = await vaultWithPin();
  await popup({ type: 'unlock-pin', pin: '482913' });
  const id = (await popup({ type: 'list' })).accounts[0].id;
  const asks = [{ type: 'set-pin', pin: '135790' }, { type: 'bio-enroll', id: 'c', salt: 's', wrapKey: toB64(randomBytes(32)) },
    { type: 'settings', confirm: false }, { type: 'settings', autolock: 60 }, { type: 'remove', id },
    { type: 'rename', id, issuer: 'a', websites: 'evil.example' }];
  for (const m of asks) assert.equal((await popup(m)).error, 'reauth', m.type);
  assert.equal((await popup({ type: 'settings', autolock: 1 })).ok, true, 'making it stricter is free');
  assert.equal((await popup({ type: 'reauth', pin: '000111' })).error, 'wrong-pin');
  assert.equal((await fresh(popup)).ok, true);
  assert.equal((await popup({ type: 'settings', confirm: false })).ok, true);
  clock.t += 3 * 60000;
  await popup({ type: 'unlock-pin', pin: '482913' });
  assert.equal((await popup({ type: 'remove', id })).error, 'reauth', 'the re-check runs out');
});

test('editing settings on disk or turning the clock back does not weaken an unlocked vault', async () => {
  const { popup, page, local, clock } = await vaultWithPin();
  await popup({ type: 'unlock-pin', pin: '482913' });
  const id = (await popup({ type: 'list' })).accounts[0].id;
  await local.set('settings', { autolock: 1e12, askEvery: false });
  assert.equal((await page({ type: 'fill', id }, 'fjordbank.example')).error, 'needs-verify');
  clock.t += 6 * 60000;
  assert.equal((await popup({ type: 'status' })).locked, true);
  await popup({ type: 'unlock-pin', pin: '482913' });
  clock.t -= 86400000;
  assert.equal((await popup({ type: 'status' })).locked, true);
});

test('the master password can be changed, keeping accounts and PIN', async () => {
  const { popup, session } = await vaultWithPin();
  await popup({ type: 'unlock-pin', pin: '482913' });
  assert.equal((await popup({ type: 'change-password', current: 'wrong wrong', next: 'a much better phrase 9' })).error, 'wrong-password');
  for (const weak of ['password123', '1234567890', 'aaaaaaaaaaaa']) assert.equal((await popup({ type: 'change-password', current: PASSWORD, next: weak })).error, 'weak-password', weak);
  assert.equal((await popup({ type: 'change-password', current: PASSWORD, next: 'a much better phrase 9' })).ok, true);
  restart(session);
  assert.equal((await popup({ type: 'unlock', password: PASSWORD })).error, 'wrong-password');
  assert.equal((await popup({ type: 'unlock', password: 'a much better phrase 9' })).pin, true);
  await popup({ type: 'lock' });
  assert.equal((await popup({ type: 'unlock-pin', pin: '482913' })).ok, true);
  assert.equal((await popup({ type: 'list' })).accounts.length, 1);
});
