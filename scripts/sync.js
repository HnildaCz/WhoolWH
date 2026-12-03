// Zkopíruje sdílenou logiku (shared/core.js) do backendu a webu.
// Spuštění: npm run sync
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'shared', 'core.js'), 'utf8');

const targets = [
  path.join(root, 'backend', 'Core.gs'),
  path.join(root, 'web', 'core.js')
];

targets.forEach(function (t) {
  fs.mkdirSync(path.dirname(t), { recursive: true });
  fs.writeFileSync(t, src);
  console.log('Zapsáno: ' + path.relative(root, t));
});
