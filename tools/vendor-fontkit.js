/* Makes src/MatCan/wwwroot/lib/fontkit-<version>.min.js and lib/LICENSE-fontkit.txt: the font reader of js/dt-pdf.js (PDF files with real text).

   node tools/vendor-fontkit.js [an empty work folder]

   It downloads the packages from the npm registry into the work folder (nothing of them stays in the repository) and bundles them ONCE with esbuild:
     npm install --ignore-scripts --save-exact fontkit@3.1.1 esbuild@0.28.2
     esbuild entry.js --bundle --minify --format=iife --global-name=fontkit --platform=browser --target=es2020
   Only the formats the app accepts are in it (TTF/OTF, WOFF, WOFF2) and only the default shaper: a script that needs more (Arabic, Indic ...) is drawn by the browser as a picture, see dt-pdf.js.
   Plain JavaScript without eval and without WebAssembly, so `script-src 'self'` is enough; the script stops when a new version brings one of them.
   A new version: change VERSION here and FONTKIT_URL in js/dt-pdf.js, run the script, delete the old file, run `node tests/e2e/pdf-check.js`. */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const VERSION = '3.1.1';
const ESBUILD = '0.28.2';
const LIB = path.join(__dirname, '..', 'src', 'MatCan', 'wwwroot', 'lib');

const work = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'fontkit-')));
fs.mkdirSync(work, { recursive: true });
const run = command => execSync(command, { cwd: work, stdio: 'inherit' });

fs.writeFileSync(path.join(work, 'package.json'), '{ "private": true }\n');
run(`npm install --ignore-scripts --no-audit --no-fund --save-exact fontkit@${VERSION} esbuild@${ESBUILD}`);
fs.writeFileSync(path.join(work, 'entry.js'), `import { create, registerFormat } from 'fontkit/core';
import { TTFFont } from 'fontkit/formats/TTFFont';
import { WOFFFont } from 'fontkit/formats/WOFFFont';
import { WOFF2Font } from 'fontkit/formats/WOFF2Font';
[TTFFont, WOFFFont, WOFF2Font].forEach(f => registerFormat(f));
export { create };
`);
run('npx esbuild entry.js --bundle --minify --format=iife --global-name=fontkit --platform=browser --target=es2020 --metafile=meta.json --outfile=out.js');

const code = fs.readFileSync(path.join(work, 'out.js'), 'utf8');
const forbidden = code.match(/\beval\s*\(|new Function\b|WebAssembly/);
if (forbidden) { throw new Error(`The bundle contains "${forbidden[0]}": the content security policy of the app would block it.`); }

// the licence of every package that is really inside
const inputs = Object.keys(JSON.parse(fs.readFileSync(path.join(work, 'meta.json'), 'utf8')).inputs);
const packages = [...new Set(inputs.map(f => (/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f) || [])[1]).filter(Boolean))].sort();
const about = packages.map(name => {
  const folder = path.join(work, 'node_modules', name);
  const p = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const file = fs.readdirSync(folder).find(f => /^licen[cs]e/i.test(f));
  const author = typeof p.author === 'string' ? p.author : (p.author && p.author.name) || '';
  return { name, version: p.version, licence: p.license, text: file ? fs.readFileSync(path.join(folder, file), 'utf8').trim() : `${p.license} license, ${author} (the package carries no licence file)` };
});
const wrong = about.filter(p => !/^(MIT|ISC|BSD|Apache-2\.0)/.test(String(p.licence)));
if (wrong.length) { throw new Error('Licence to check: ' + wrong.map(p => p.name + ' ' + p.licence).join(', ')); }

const target = `fontkit-${VERSION}.min.js`;
fs.writeFileSync(path.join(LIB, target), `/*! fontkit ${VERSION} (${about.map(p => p.name + ' ' + p.version).join(', ')}); licences: LICENSE-fontkit.txt; built by tools/vendor-fontkit.js with esbuild ${ESBUILD}:
 *  esbuild entry.js --bundle --minify --format=iife --global-name=fontkit --platform=browser --target=es2020 (entry: fontkit/core + TTFFont, WOFFFont, WOFF2Font) */
${code}`);
fs.writeFileSync(path.join(LIB, 'LICENSE-fontkit.txt'), `${target} is made of these packages of the npm registry:\n\n` + about.map(p => `==== ${p.name} ${p.version} (${p.licence}) ====\n\n${p.text}\n`).join('\n'));
console.log(`${target}: ${Math.round(fs.statSync(path.join(LIB, target)).size / 1024)} KB, ${about.map(p => `${p.name} ${p.version} ${p.licence}`).join(', ')}`);
