// The vault, driven the way the popup and pages drive it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCore } = require('../extension/lib/core.js');
const { totp } = require('../extension/lib/totp.js');
const { deriveKey, seal, open } = require('../extension/lib/vault.js');
const match = require('../extension/lib/match.js');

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
const FJORD = 'otpauth://totp/Fjord%20Bank:maya%40kestrel.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Fjord%20Bank';

test('encryption round-trips and a wrong password is refused', async () => {
  const salt = new Uint8Array(16).fill(7);
  const key = await deriveKey('hunter2hunter2', salt, 1000);
  const box = await seal(key, { accounts: [{ secret: 'JBSWY3DPEHPK3PXP' }] });
  assert.deepEqual(await open(key, box), { accounts: [{ secret: 'JBSWY3DPEHPK3PXP' }] });
  assert.ok(!JSON.stringify(box).includes('JBSWY3DPEHPK3PXP'));
  const wrong = await deriveKey('hunter3hunter3', salt, 1000);
  await assert.rejects(open(wrong, box), /wrong-password/);
  const again = await seal(key, { accounts: [] });
  assert.notEqual(again.iv, (await seal(key, { accounts: [] })).iv);
});

test('first run: create, add, list, lock, unlock', async () => {
  const { popup, local, clock } = setup();
  assert.deepEqual(await popup({ type: 'status' }), { exists: false, locked: true, autolock: 5, confirm: true, pin: false, bio: false, left: 0, pinSaved: false, upgrade: false });
  assert.equal((await popup({ type: 'create', password: 'short' })).error, 'short-password');
  assert.equal((await popup({ type: 'create', password: PASSWORD })).ok, true);
  assert.equal((await popup({ type: 'create', password: PASSWORD })).error, 'exists');

  const added = await popup({ type: 'add', uri: FJORD });
  assert.equal(added.account.issuer, 'Fjord Bank');
  assert.equal(added.account.code, await totp({ secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }, clock.t));
  assert.equal(added.account.secret, undefined, 'secrets never leave the core');
  assert.equal((await popup({ type: 'add', uri: FJORD })).error, 'duplicate');
  assert.equal((await popup({ type: 'add', issuer: 'X', secret: 'not base32!' })).error, 'bad-secret');
  assert.equal((await popup({ type: 'add', issuer: 'X', secret: 'JBSWY3DP' })).error, 'short-secret');

  // Nothing readable is on disk.
  const disk = JSON.stringify([...local.raw.entries()]);
  assert.ok(!disk.includes('GEZDGNBV'), 'setup keys are only ever stored encrypted');

  await popup({ type: 'lock' });
  assert.equal((await popup({ type: 'list' })).locked, true);
  assert.equal((await popup({ type: 'unlock', password: 'wrong password' })).error, 'wrong-password');
  assert.equal((await popup({ type: 'unlock', password: PASSWORD })).ok, true);
  assert.equal((await popup({ type: 'list' })).accounts.length, 1);
});

test('the vault locks itself after the chosen time', async () => {
  const { popup, clock } = setup();
  await popup({ type: 'create', password: PASSWORD });
  clock.t += 4 * 60000;
  assert.equal((await popup({ type: 'status' })).locked, false);
  clock.t += 6 * 60000;
  assert.equal((await popup({ type: 'status' })).locked, true);
  await popup({ type: 'unlock', password: PASSWORD });
  assert.equal((await popup({ type: 'settings', autolock: 60 })).ok, true);
  assert.equal((await popup({ type: 'settings', autolock: 99999 })).error, 'bad-setting');
  clock.t += 30 * 60000;
  assert.equal((await popup({ type: 'status' })).locked, false);
});

test('a page can only do what a page should', async () => {
  const { popup, page } = setup();
  await popup({ type: 'create', password: PASSWORD });
  await popup({ type: 'settings', confirm: true });
  await popup({ type: 'add', uri: FJORD });
  await popup({ type: 'unlock', password: PASSWORD });
  const [first] = (await popup({ type: 'list' })).accounts;
  await popup({ type: 'rename', id: first.id, issuer: first.issuer, label: first.label, websites: 'online.fjordbank.example' });
  for (const type of ['create', 'unlock', 'unlock-pin', 'unlock-bio', 'set-pin', 'bio-info', 'bio-enroll', 'bio-remove', 'bio-cred', 'list', 'add', 'remove', 'rename', 'settings', 'reauth', 'elevated', 'change-password', 'would-save']) {
    assert.equal((await page({ type, password: PASSWORD, uri: FJORD }, 'evil.example')).error, 'forbidden', type);
  }
  // The right site gets its code; an unrelated site gets none.
  const here = await page({ type: 'match' }, 'online.fjordbank.example');
  assert.equal(here.matches.length, 1, 'offered on the website it is saved for');
  assert.equal(here.matches[0].secret, undefined);
  assert.equal(here.matches[0].code, undefined, 'with confirmation on, a page never sees the digits');
  const there = await page({ type: 'match' }, 'evil.example');
  assert.deepEqual([there.matches.length, there.others], [0, 1]);
  const list = await page({ type: 'choices' }, 'evil.example');
  assert.deepEqual(Object.keys(list.accounts[0]).sort(), ['digits', 'id', 'issuer', 'label', 'period']);
});

test('detect, accept, fill and undo from a page', async () => {
  const { popup, page, clock, core } = setup();
  await popup({ type: 'create', password: PASSWORD });
  await popup({ type: 'settings', confirm: false }); // confirmation has its own tests

  const found = await page({ type: 'found', uri: FJORD }, 'fjordbank.example');
  assert.equal(found.issuer, 'Fjord Bank');
  assert.equal(found.duplicate, false);
  assert.equal((await popup({ type: 'list' })).accounts.length, 0, 'nothing is saved until accepted');

  const ok = await page({ type: 'accept', token: found.token }, 'fjordbank.example');
  assert.equal(ok.ok, true);
  assert.equal((await page({ type: 'accept', token: found.token }, 'fjordbank.example')).error, 'expired');

  // Added on fjordbank.example: offered there, not on a subdomain, which is another website.
  assert.equal((await page({ type: 'match' }, 'login.fjordbank.example')).matches.length, 0);
  const m = await page({ type: 'match' }, 'fjordbank.example');
  assert.equal(m.matches[0].id, ok.account.id);
  const filled = await page({ type: 'fill', id: ok.account.id }, 'fjordbank.example');
  assert.equal(filled.code, await totp({ secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }, clock.t));

  // Choosing it by hand on another site links that site.
  assert.equal((await page({ type: 'match' }, 'fjord-cards.example')).matches.length, 0);
  // Saving a new website is confirmed even with prompts off.
  assert.equal((await page({ type: 'fill', id: ok.account.id, link: true }, 'fjord-cards.example')).error, 'needs-verify');
  await core.handle({ type: 'fill', id: ok.account.id, link: true }, { trusted: false, confirmed: true, host: 'fjord-cards.example' });
  assert.equal((await page({ type: 'match' }, 'fjord-cards.example')).matches.length, 1);

  assert.equal((await page({ type: 'found', uri: FJORD }, 'fjordbank.example')).duplicate, true);
  assert.equal((await page({ type: 'found', uri: 'https://example.com' }, 'x.example')).error, 'no-otp');

  // Undo works right after adding, not later.
  clock.t += 3 * 60000;
  assert.equal((await page({ type: 'undo', id: ok.account.id }, 'fjordbank.example')).error, 'forbidden');
  const second = await page({ type: 'found', uri: FJORD.replace('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP') }, 'quill.example');
  const acc = await page({ type: 'accept', token: second.token }, 'quill.example');
  assert.equal((await page({ type: 'undo', id: acc.account.id }, 'quill.example')).ok, true);
  assert.equal((await popup({ type: 'list' })).accounts.length, 1);
});

test('when locked, pages learn nothing and adding waits', async () => {
  const { popup, page, core } = setup();
  await popup({ type: 'create', password: PASSWORD });
  await popup({ type: 'settings', confirm: true });
  const { account } = await popup({ type: 'add', uri: FJORD });
  await popup({ type: 'rename', id: account.id, issuer: 'Fjord Bank', label: '', websites: 'fjordbank.example' });
  await popup({ type: 'lock' });
  // Names are listed while locked (so one confirmation is enough); never a code or a key.
  const m = await page({ type: 'match' }, 'fjordbank.example');
  assert.deepEqual([m.locked, m.matches.length, m.matches[0].code, m.matches[0].secret], [true, 1, undefined, undefined]);
  const c = await page({ type: 'choices' }, 'fjordbank.example');
  assert.equal(c.accounts[0].issuer, 'Fjord Bank');
  assert.ok(!JSON.stringify([m, c]).includes('GEZDGNBV'));
  assert.equal((await page({ type: 'fill', id: m.matches[0].id }, 'fjordbank.example')).locked, true);
  const found = await page({ type: 'found', uri: FJORD.replace('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP') }, 'quill.example');
  assert.equal(found.locked, true);
  assert.equal((await page({ type: 'accept', token: found.token }, 'quill.example')).locked, true);
  await popup({ type: 'unlock', password: PASSWORD });
  assert.equal((await page({ type: 'accept', token: found.token }, 'quill.example')).error, 'needs-verify');
  assert.equal((await core.handle({ type: 'accept', token: found.token }, { trusted: false, confirmed: true, host: 'quill.example' })).ok, true);
});

test('accounts can be renamed from the popup only', async () => {
  const { popup, page } = setup();
  await popup({ type: 'create', password: PASSWORD });
  const { account } = await popup({ type: 'add', uri: FJORD });
  assert.equal((await page({ type: 'rename', id: account.id, issuer: 'X' }, 'fjordbank.example')).error, 'forbidden');
  assert.equal((await popup({ type: 'rename', id: account.id, issuer: '  ' })).error, 'empty-name');
  const r = await popup({ type: 'rename', id: account.id, issuer: 'Fjord (work)\u0000', label: 'work login' });
  assert.deepEqual([r.account.issuer, r.account.label], ['Fjord (work)', 'work login']);
  assert.equal((await popup({ type: 'list' })).accounts[0].issuer, 'Fjord (work)');
});

test('lookalike domains never get a code, and undo is limited to the site that added it', async () => {
  const { popup, page, session } = setup();
  await popup({ type: 'create', password: PASSWORD });
  await popup({ type: 'settings', confirm: false });
  const found = await page({ type: 'found', uri: FJORD }, 'fjordbank.example');
  const ok = await page({ type: 'accept', token: found.token }, 'fjordbank.example');
  // Tied to fjordbank.example now: fjordbank.co shares the name but is another site.
  assert.equal((await page({ type: 'match' }, 'fjordbank.co')).matches.length, 0);
  assert.equal((await page({ type: 'undo', id: ok.account.id }, 'evil.example')).error, 'forbidden');
  assert.equal((await page({ type: 'found', uri: 'otpauth://totp/a?secret=' + 'A'.repeat(3000) }, 'x.example')).error, 'no-otp');
  for (let i = 0; i < 40; i++) await page({ type: 'found', uri: FJORD }, 'x.example');
  assert.ok(Object.keys(await session.get('pending')).length <= 20, 'a page cannot pile up setup codes');
});

test('sites, code fields and setup pages are recognised', () => {
  assert.equal(match.siteOf('accounts.google.com'), 'google.com');
  assert.equal(match.siteOf('www.example.co.uk'), 'example.co.uk');
  assert.equal(match.siteOf('localhost'), 'localhost');
  assert.equal(match.siteOf('192.168.1.10'), '192.168.1.10');
  // A name proves nothing: nothing is offered until the account is tied to an address.
  for (const h of ['github.com', 'github.evil.example', 'paypal.xyz', 'attacker.github.io']) assert.ok(!match.accountMatchesHost({ issuer: 'GitHub', hosts: [] }, h), h);
  assert.ok(!match.accountMatchesHost({ hosts: ['github.io'] }, 'attacker.github.io'));
  assert.ok(match.accountMatchesHost({ hosts: ['google.com'] }, 'accounts.google.com'));
  assert.equal(match.siteOf('me.github.io'), 'me.github.io');

  const yes = [
    { type: 'text', autocomplete: 'one-time-code' },
    { type: 'text', name: 'otp', maxLength: 6 },
    { type: 'tel', id: 'totpPin', maxLength: 6 },
    { type: 'text', placeholder: '6-digit code', inputMode: 'numeric', maxLength: 6 },
    { type: 'text', ariaLabel: 'Verification code' },
    { type: 'password', name: 'mfa_code' },
    { type: 'number', labelText: 'Enter the code from your authenticator app: authentication code' },
  ];
  const no = [
    { type: 'text', name: 'zip', maxLength: 6, inputMode: 'numeric' },
    { type: 'password', name: 'password', autocomplete: 'current-password' },
    { type: 'email', name: 'otp_email' },
    { type: 'text', name: 'q', placeholder: 'Search' },
    { type: 'text', name: 'promo_code', maxLength: 8 },
    { type: 'tel', name: 'phone', maxLength: 10 },
    { type: 'text', name: 'card_security_code', autocomplete: 'cc-csc' },
  ];
  yes.forEach(f => assert.ok(match.scoreField(f) >= 2, JSON.stringify(f)));
  no.forEach(f => assert.ok(match.scoreField(f) < 2, JSON.stringify(f)));

  assert.ok(match.mentionsSetup('Scan this QR code with your authenticator app'));
  assert.ok(match.mentionsSetup('Set up two-factor authentication'));
  assert.ok(!match.mentionsSetup('Our team, our story, our avatars'));
  assert.ok(match.isQrCandidate(200, 204));
  assert.ok(!match.isQrCandidate(40, 40));
  assert.ok(!match.isQrCandidate(300, 120));
});

test('a vault from the previous version keeps its accounts and gets a name list on unlock', async () => {
  const { popup, page, local } = setup();
  await popup({ type: 'create', password: PASSWORD });
  const { account } = await popup({ type: 'add', uri: FJORD });
  await popup({ type: 'rename', id: account.id, issuer: 'Fjord Bank', label: '', websites: 'fjordbank.example' });
  await local.remove('index');                     // what 1.0.0 left on disk
  await popup({ type: 'lock' });
  assert.equal((await page({ type: 'match' }, 'fjordbank.example')).matches.length, 0);
  await popup({ type: 'unlock', password: PASSWORD });
  await popup({ type: 'lock' });
  assert.equal((await page({ type: 'match' }, 'fjordbank.example')).matches[0].issuer, 'Fjord Bank');
});

test('every fill is confirmed by default, and settings from an older version are carried in once', async () => {
  const { popup, page, local, session } = setup();
  await popup({ type: 'create', password: PASSWORD });
  const { account } = await popup({ type: 'add', uri: FJORD });
  const V = require('../extension/lib/vault.js');
  const key = V.fromB64(await session.get('key')), box = await local.get('vault');
  const data = await open(key, box); delete data.prefs;                         // an older vault
  await local.set('vault', Object.assign({}, box, await seal(key, data)));
  await local.set('settings', { autolock: 15, everyFill: false });              // what 1.0.2 saved
  await popup({ type: 'lock' });
  await popup({ type: 'unlock', password: PASSWORD });
  assert.equal((await popup({ type: 'status' })).confirm, true);
  assert.equal((await popup({ type: 'status' })).autolock, 15);
  assert.equal((await page({ type: 'fill', id: account.id }, 'fjordbank.example')).error, 'needs-verify');
});

test('an account belongs to the exact address it was added on; a subdomain is a different website', async () => {
  const { popup, page, core } = setup();
  await popup({ type: 'create', password: PASSWORD });
  await popup({ type: 'settings', confirm: false });
  const add = async (secret, host) => {
    const f = await page({ type: 'found', uri: 'otpauth://totp/Qstellar:me?secret=' + secret + '&issuer=Qstellar' }, host);
    return (await page({ type: 'accept', token: f.token }, host)).account.id;
  };
  const main = await add('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'qstellar.example');
  const dev = await add('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 'dev.qstellar.example');
  const ids = async host => (await page({ type: 'match' }, host)).matches.map(a => a.id);
  assert.deepEqual(await ids('qstellar.example'), [main]);
  assert.deepEqual(await ids('www.qstellar.example'), [main]);
  assert.deepEqual(await ids('dev.qstellar.example'), [dev]);
  assert.deepEqual(await ids('admin.qstellar.example'), []);
  // Picking one on a new address remembers that address.
  await core.handle({ type: 'fill', id: dev, link: true }, { trusted: false, confirmed: true, host: 'admin.qstellar.example' });
  assert.deepEqual(await ids('admin.qstellar.example'), [dev]);
  assert.deepEqual(await ids('qstellar.example'), [main]);
  // The list holds while locked too.
  await popup({ type: 'lock' });
  assert.deepEqual(await ids('dev.qstellar.example'), [dev]);
});

test('older accounts keep matching, then settle on the address they are first used on', async () => {
  const { popup, page, local, session } = setup();
  await popup({ type: 'create', password: PASSWORD });
  await popup({ type: 'settings', confirm: false });
  const { account } = await popup({ type: 'add', uri: FJORD });
  // As 1.0.x stored it: a domain, no exact address.
  const key = require('../extension/lib/vault.js').fromB64(await session.get('key'));
  const box = await local.get('vault');
  const data = await open(key, box);
  data.accounts[0].hosts = ['fjordbank.example']; delete data.accounts[0].urls;
  await local.set('vault', Object.assign({}, box, await seal(key, data)));
  assert.equal((await page({ type: 'match' }, 'login.fjordbank.example')).matches.length, 1);
  await page({ type: 'fill', id: account.id }, 'login.fjordbank.example');
  assert.deepEqual((await popup({ type: 'list' })).accounts[0].sites, ['login.fjordbank.example']);
  assert.equal((await page({ type: 'match' }, 'fjordbank.example')).matches.length, 0);
});

test('websites can be edited from the popup', async () => {
  const { popup, page } = setup();
  await popup({ type: 'create', password: PASSWORD });
  const { account } = await popup({ type: 'add', uri: FJORD });
  const base = { type: 'rename', id: account.id, issuer: 'Fjord', label: '' };
  assert.equal((await popup(Object.assign({ websites: 'http://' }, base))).error, 'bad-website');
  await popup(Object.assign({ websites: 'https://App.Fjord.example/login, www.fjord.example' }, base));
  assert.deepEqual((await popup({ type: 'list' })).accounts[0].sites, ['app.fjord.example', 'fjord.example']);
  assert.equal((await page({ type: 'match' }, 'app.fjord.example')).matches.length, 1);
  assert.equal((await page({ type: 'match' }, 'other.fjord.example')).matches.length, 0);
});
