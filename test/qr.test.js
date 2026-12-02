// QR reading, end to end the way the extension does it: a "screenshot" is drawn in
// memory with a QR code somewhere on it, the page rectangle is turned into a crop,
// the crop is decoded, and the link is parsed.
const test = require('node:test');
const assert = require('node:assert/strict');
const jsQR = require('../extension/vendor/jsQR.js');
const qrcode = require('qrcode-generator');
const { parseOtpauth } = require('../extension/lib/totp.js');
const { cropRect } = require('../extension/lib/match.js');

const URI = 'otpauth://totp/Quill%20Notes:maya%40quill.example?secret=ONSWG4TFOQYTEMZU&issuer=Quill%20Notes';

// A white RGBA image with a QR code painted at (left, top). Returns the QR's rectangle in image pixels.
function screenshot(width, height, text, left, top, modulePx, colors) {
  const { dark = [16, 19, 28], light = [255, 255, 255], page = [245, 245, 243] } = colors || {};
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...page, 255], i * 4);
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), quiet = 2, size = (n + quiet * 2) * modulePx;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.floor(y / modulePx) - quiet, c = Math.floor(x / modulePx) - quiet;
    const on = r >= 0 && c >= 0 && r < n && c < n && q.isDark(r, c);
    data.set([...(on ? dark : light), 255], ((top + y) * width + left + x) * 4);
  }
  return { data, width, height, qr: { x: left, y: top, w: size, h: size } };
}
function crop(img, c) {
  const out = new Uint8ClampedArray(c.w * c.h * 4);
  for (let y = 0; y < c.h; y++) {
    const from = ((c.y + y) * img.width + c.x) * 4;
    out.set(img.data.subarray(from, from + c.w * 4), y * c.w * 4);
  }
  return out;
}
function read(img, pageRect, viewportWidth, pad) {
  const c = cropRect(pageRect, viewportWidth, img.width, img.height, pad);
  const hit = jsQR(crop(img, c), c.w, c.h, { inversionAttempts: 'attemptBoth' });
  return hit && hit.data;
}

test('a setup QR is read from a screenshot and parsed into an account', () => {
  const img = screenshot(900, 700, URI, 120, 160, 4);
  const text = read(img, img.qr, 900, 10);
  assert.equal(text, URI);
  assert.deepEqual(parseOtpauth(text), {
    issuer: 'Quill Notes', label: 'maya@quill.example', secret: 'ONSWG4TFOQYTEMZU', algorithm: 'SHA1', digits: 6, period: 30,
  });
});

test('it still reads on a 2x display, where the screenshot is twice the page size', () => {
  const img = screenshot(1800, 1400, URI, 240, 320, 8);
  // The page thinks in CSS pixels: half the screenshot's.
  const pageRect = { x: img.qr.x / 2, y: img.qr.y / 2, w: img.qr.w / 2, h: img.qr.h / 2 };
  assert.equal(read(img, pageRect, 900, 10), URI);
});

test('a loose hand-dragged box around the QR still reads', () => {
  const img = screenshot(900, 700, URI, 300, 200, 4);
  const loose = { x: img.qr.x - 70, y: img.qr.y - 45, w: img.qr.w + 130, h: img.qr.h + 110 };
  assert.equal(read(img, loose, 900, 10), URI);
});

test('a light-on-dark QR (dark-mode site) reads', () => {
  const img = screenshot(900, 700, URI, 100, 100, 4, { dark: [240, 240, 240], light: [20, 22, 30], page: [20, 22, 30] });
  assert.equal(read(img, img.qr, 900, 10), URI);
});

test('a box with no QR in it finds nothing', () => {
  const img = screenshot(900, 700, URI, 500, 400, 4);
  assert.equal(read(img, { x: 20, y: 20, w: 200, h: 200 }, 900, 10), null);
});

test('crop rectangles are scaled, padded and kept inside the image', () => {
  assert.deepEqual(cropRect({ x: 10, y: 20, w: 100, h: 50 }, 1000, 2000, 1200, 0), { x: 20, y: 40, w: 200, h: 100 });
  assert.deepEqual(cropRect({ x: 0, y: 0, w: 100, h: 100 }, 1000, 1000, 800, 10), { x: 0, y: 0, w: 110, h: 110 });
  assert.deepEqual(cropRect({ x: 950, y: 750, w: 100, h: 100 }, 1000, 1000, 800, 0), { x: 950, y: 750, w: 50, h: 50 });
});
