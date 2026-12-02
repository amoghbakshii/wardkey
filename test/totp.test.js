const test = require('node:test');
const assert = require('node:assert/strict');
const { hotp, totp, base32Decode, parseOtpauth } = require('../extension/lib/totp.js');

const ascii = s => new TextEncoder().encode(s);
// RFC 6238, appendix B. Each hash uses its own seed length.
const SEEDS = {
  SHA1: ascii('12345678901234567890'),
  SHA256: ascii('12345678901234567890123456789012'),
  SHA512: ascii('1234567890123456789012345678901234567890123456789012345678901234'),
};
const VECTORS = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];

test('TOTP matches every RFC 6238 test vector', async () => {
  for (const [time, sha1, sha256, sha512] of VECTORS) {
    const counter = Math.floor(time / 30);
    assert.equal(await hotp(SEEDS.SHA1, counter, { digits: 8, algorithm: 'SHA1' }), sha1);
    assert.equal(await hotp(SEEDS.SHA256, counter, { digits: 8, algorithm: 'SHA256' }), sha256);
    assert.equal(await hotp(SEEDS.SHA512, counter, { digits: 8, algorithm: 'SHA512' }), sha512);
  }
});

test('totp() works from a base32 secret and the clock', async () => {
  // GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ is base32 for the RFC SHA1 seed
  const account = { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', digits: 6, period: 30 };
  assert.equal(await totp(account, 59 * 1000), '287082');
  assert.equal(await totp(account, 1111111109 * 1000), '081804');
  assert.equal(await totp({ ...account, period: 60 }, 59 * 1000), await totp({ ...account, period: 60 }, 1000));
});

test('base32 decoding tolerates spacing, case and padding, and rejects junk', () => {
  assert.equal(Buffer.from(base32Decode('JBSWY3DPEHPK3PXP')).toString('hex'), '48656c6c6f21deadbeef');
  assert.deepEqual(base32Decode('jbsw y3dp-ehpk 3pxp'), base32Decode('JBSWY3DPEHPK3PXP'));
  assert.deepEqual(base32Decode('MZXW6==='), new Uint8Array([0x66, 0x6f, 0x6f]));
  assert.throws(() => base32Decode('not a key!'), /bad-secret/);
  assert.throws(() => base32Decode(''), /bad-secret/);
});

test('otpauth links are parsed, with defaults', () => {
  const a = parseOtpauth('otpauth://totp/Fjord%20Bank:maya%40kestrel.example?secret=jbswy3dpehpk3pxp&issuer=Fjord%20Bank');
  assert.deepEqual(a, { issuer: 'Fjord Bank', label: 'maya@kestrel.example', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 });
  const b = parseOtpauth('otpauth://totp/alice?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=60');
  assert.deepEqual(b, { issuer: 'alice', label: '', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60 });
  const c = parseOtpauth('otpauth://totp/Harbor:mokafor?secret=JBSWY3DPEHPK3PXP');
  assert.equal(c.issuer, 'Harbor');
  assert.equal(c.label, 'mokafor');
});

test('links that are not usable are refused', () => {
  assert.throws(() => parseOtpauth('https://example.com'), /not-otpauth/);
  assert.throws(() => parseOtpauth('hello'), /not-otpauth/);
  assert.throws(() => parseOtpauth('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1'), /hotp-unsupported/);
  assert.throws(() => parseOtpauth('otpauth://totp/x?secret=!!!'), /bad-secret/);
  assert.throws(() => parseOtpauth('otpauth://totp/x'), /bad-secret/);
  assert.throws(() => parseOtpauth('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=12'), /bad-digits/);
});
