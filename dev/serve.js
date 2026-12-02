// Dev only: serves the project folder so dev/harness.html can load the extension's files.
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/dev/harness.html';
  const file = path.join(root, p);
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    // The confirmation panel, framed by the page script: give it the chrome.* stand-in.
    if (p === '/extension/popup/verify.html') data = String(data).replace('<head>', '<head><script src="/dev/stub.js"></script>');
    res.end(data);
  });
}).listen(Number(process.env.PORT) || 4173, '127.0.0.1', function () { console.log('harness on http://localhost:' + this.address().port); });
