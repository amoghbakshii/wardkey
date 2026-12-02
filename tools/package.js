// Builds the zip to upload to the Chrome Web Store: dist/wardkey-<version>.zip
// Runs the checks first and refuses to build if any fail.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const ext = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
const fail = msg => { console.error('Not packaged: ' + msg); process.exit(1); };

// 1. Only files the extension uses go in; nothing from dev/, test/ or tools/.
const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name.startsWith('.')) continue;
    if (fs.statSync(full).isDirectory()) walk(full);
    else files.push(path.relative(ext, full));
  }
})(ext);
const allowed = /^(manifest\.json|background\.js|(lib|content|popup|vendor)\/[\w.-]+\.(js|html|css)|fonts\/[\w-]+\.woff2|icons\/icon(16|32|48|128)\.png|licenses\/[\w.-]+\.txt)$/;
const odd = files.filter(f => !allowed.test(f.split(path.sep).join('/')));
if (odd.length) fail('unexpected files in extension/: ' + odd.join(', '));

// 2. Store rules: version, description length, icons present, no remote code.
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) fail('bad version');
if (manifest.description.length > 132) fail('description over 132 characters');
for (const s of ['16', '32', '48', '128']) if (!files.includes(path.join('icons', 'icon' + s + '.png'))) fail('missing icon ' + s);
for (const f of files.filter(f => /\.(js|html)$/.test(f) && !f.startsWith('vendor'))) {
  const src = fs.readFileSync(path.join(ext, f), 'utf8');
  if (/<script[^>]+src=["']https?:/i.test(src) || /\bimportScripts\(\s*['"]https?:/.test(src)) fail('remote code in ' + f);
  if (/\beval\(|new Function\(/.test(src)) fail('eval in ' + f);
  if (/__lkShared|dev\/stub/.test(src)) fail('dev harness code in ' + f);
}

// 3. Tests must pass.
try { execFileSync('node', ['--test', 'test/'], { cwd: root, stdio: 'pipe' }); }
catch (e) { process.stdout.write(String(e.stdout || '')); fail('tests failed'); }

// 4. Zip it.
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const out = path.join(root, 'dist', 'wardkey-' + manifest.version + '.zip');
if (fs.existsSync(out)) fs.unlinkSync(out);
execFileSync('zip', ['-X', '-q', '-r', out, ...files], { cwd: ext });
console.log('Packaged ' + files.length + ' files: ' + path.relative(root, out) + ' (' + Math.round(fs.statSync(out).size / 1024) + ' KB)');
