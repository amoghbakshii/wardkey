// Captures the Chrome Web Store images with headless Chrome:
//   store/screenshot-1..5.png (1280x800), store/promo-small.png (440x280), store/promo-marquee.png (1400x560)
// Needs the dev server running (node dev/serve.js) and Google Chrome installed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const BASE = process.env.BASE || 'http://localhost:4173';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(__dirname, '..', 'store');
const PORT = 9333;
const JOBS = [
  ...[1, 2, 3, 4, 5].map(s => ({ url: '/dev/shots.html?s=' + s, w: 1280, h: 800, file: 'screenshot-' + s + '.png', ready: true })),
  { url: '/dev/promo.html?t=small', w: 440, h: 280, file: 'promo-small.png' },
  { url: '/dev/promo.html?t=marquee', w: 1400, h: 560, file: 'promo-marquee.png' },
];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wardkey-shots-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile,
    '--hide-scrollbars', '--force-color-profile=srgb', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  try {
    let version;
    for (let i = 0; i < 50 && !version; i++) { try { version = await (await fetch('http://127.0.0.1:' + PORT + '/json/version')).json(); } catch (e) { await sleep(200); } }
    if (!version) throw new Error('Chrome did not start');
    for (const job of JOBS) await capture(job);
  } finally {
    chrome.kill();
    await sleep(300);
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

async function capture(job) {
  const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
  const call = (method, params) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });

  await call('Emulation.setDeviceMetricsOverride', { width: job.w, height: job.h, deviceScaleFactor: 1, mobile: false });
  await call('Page.enable');
  await call('Page.navigate', { url: BASE + job.url });
  if (job.ready) {
    for (let i = 0; i < 60; i++) {
      const r = await call('Runtime.evaluate', { expression: '!!window.__ready', returnByValue: true });
      if (r.result && r.result.result && r.result.result.value) break;
      await sleep(250);
    }
  }
  await sleep(1800); // let entrance animations settle
  const shot = await call('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: job.w, height: job.h, scale: 1 } });
  fs.writeFileSync(path.join(OUT, job.file), Buffer.from(shot.result.data, 'base64'));
  console.log('saved store/' + job.file);
  ws.close();
  await fetch('http://127.0.0.1:' + PORT + '/json/close/' + target.id);
}

main().catch(e => { console.error(e); process.exit(1); });
