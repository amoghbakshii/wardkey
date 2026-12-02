// Copies the third-party files the extension ships with out of node_modules.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const copies = [
  ['node_modules/jsqr/dist/jsQR.js', 'extension/vendor/jsQR.js'],
  ['node_modules/@fontsource-variable/anybody/files/anybody-latin-wdth-normal.woff2', 'extension/fonts/anybody.woff2'],
  ['node_modules/@fontsource-variable/onest/files/onest-latin-wght-normal.woff2', 'extension/fonts/onest.woff2'],
  ['node_modules/@fontsource-variable/martian-mono/files/martian-mono-latin-wght-normal.woff2', 'extension/fonts/martian-mono.woff2'],
];
for (const [from, to] of copies) {
  fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true });
  fs.copyFileSync(path.join(root, from), path.join(root, to));
  console.log(to);
}
