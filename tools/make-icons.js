// Draws the toolbar icon (a wardkey on blued steel) at each size Chrome asks for.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BG = [18, 25, 48], KEY = [222, 138, 80];

function inKey(x, y) {
  const dx = x - 0.33, dy = y - 0.5, d = Math.hypot(dx, dy);
  if (d <= 0.2 && d >= 0.115) return true;                              // bow
  if (x >= 0.5 && x <= 0.88 && y >= 0.455 && y <= 0.545) return true;   // shaft
  if (x >= 0.66 && x <= 0.735 && y >= 0.545 && y <= 0.7) return true;   // bit
  if (x >= 0.805 && x <= 0.88 && y >= 0.545 && y <= 0.65) return true;  // bit
  return false;
}
function inPlate(x, y) {
  const r = 0.22, cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size) {
  const ss = 4, raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let plate = 0, key = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const x = (px + (sx + 0.5) / ss) / size, y = (py + (sy + 0.5) / ss) / size;
        if (inPlate(x, y)) { plate++; if (inKey(x, y)) key++; }
      }
      const n = ss * ss, o = py * (size * 4 + 1) + 1 + px * 4, k = plate ? key / plate : 0;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(BG[i] * (1 - k) + KEY[i] * k);
      raw[o + 3] = Math.round((plate / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const out = path.join(__dirname, '..', 'extension', 'icons');
fs.mkdirSync(out, { recursive: true });
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(out, `icon${s}.png`), png(s));
console.log('icons written');
