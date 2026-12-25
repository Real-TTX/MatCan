#!/usr/bin/env node
/* Makes the designs of the folder "Beispiele" that every new account starts with (Services/ExampleSeeder): src/MatCan/Demo/examples/<n>-<slug>.json with the document and .png with its picture.

   node tools/examples-build.js

   Each one is a copy of a strong template, with two differences: the fields are gone (the sample value is plain text, so a double click on "Anna Beispiel" edits "Anna Beispiel" and not {{Name}}), and
   the picture is drawn here, once, the way the editor draws it after a save (480 px, the front of a folded card): a folder tile shows saved pictures only, and a new account has nothing that could make
   them. Run it again when one of the templates below or the engine changes, LOOK at the pictures, and commit both files. Playwright comes from tests/e2e/node_modules. */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const wwwroot = path.join(root, 'src', 'MatCan', 'wwwroot');
const demo = path.join(root, 'src', 'MatCan', 'Demo');
const out = path.join(demo, 'examples');

/** In the order of the folder; the names are short enough for a tile on a phone. Mixed on purpose: a card to print, a poster, a square post, a small card with two sides; light and dark, no two of one colour. */
const EXAMPLES = [
  { file: '1-einladung', name: 'Einladung', template: 'kindergeburtstag-dino' },
  { file: '2-poster', name: 'Poster', template: 'plakat-event-festival' },
  { file: '3-instagram', name: 'Instagram-Beitrag', template: 'gartenparty-wimpel' },
  { file: '4-visitenkarte', name: 'Visitenkarte', template: 'visitenkarte-modern' },
];

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The document without fields: every placeholder is its sample value, what was shown only when a field had a value is simply there. */
function plain(document) {
  const doc = JSON.parse(JSON.stringify(document));
  const samples = new Map(doc.fields.map(f => [f.key.toLowerCase(), f.sample]));
  const walk = list => list.forEach(e => {
    if (typeof e.text === 'string') { e.text = e.text.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g, (all, key) => samples.get(key.toLowerCase()) ?? ''); }
    if ('showIf' in e) { e.showIf = null; }
    if (Array.isArray(e.children)) { walk(e.children); }
  });
  doc.pages.forEach(p => walk(p.elements));
  doc.fields = [];
  if (/\{\{|"field":/.test(JSON.stringify(doc))) { throw new Error('a field is left (a picture or a code that takes its value from one): choose another template or extend plain()'); }
  return doc;
}

(async () => {
  const { launch } = require(path.join(root, 'tests', 'e2e', 'lib.js'))([]);
  const builtin = new Map(readJson(path.join(wwwroot, 'builtin', 'builtin.json')).map(a => [a.key.toLowerCase(), a.file]));
  const fonts = readJson(path.join(wwwroot, 'fonts', 'fonts.json')).map(f => ({ family: f.family, weight: f.weight, style: f.style, url: '/fonts/' + f.file }));
  const types = { '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  try {
    const page = await browser.newPage();
    // no server: the browser asks an address that does not exist and gets the files of wwwroot
    await page.route('http://matcan.test/**', route => {
      const url = decodeURIComponent(new URL(route.request().url()).pathname);
      if (url === '/') { return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><script src="/js/dt-engine.js"></script>' }); }
      const file = path.join(wwwroot, url.startsWith('/media/') ? path.join('builtin', builtin.get(url.slice(7).toLowerCase()) || 'none') : url);
      return fs.existsSync(file) ? route.fulfill({ contentType: types[path.extname(file)], body: fs.readFileSync(file) }) : route.fulfill({ status: 404 });
    });
    await page.goto('http://matcan.test/');
    for (const example of EXAMPLES) {
      const template = readJson(path.join(demo, 'templates', example.template + '.json'));
      const document_ = plain(template.document);
      const result = await page.evaluate(async ({ doc, faces }) => {
        const icons = (await (await fetch('/lib/icons.json')).json()).icons;
        const warnings = [];
        const blob = await window.DtEngine.rasterize(window.DtEngine.normalize(doc), {}, {
          page: 0, preview: 'front', maxWidth: 480, fonts: faces, assetUrl: key => '/media/' + encodeURIComponent(key), icon: name => (icons[name] ? icons[name].b : null), onWarning: m => warnings.push(m),
        });
        return { warnings, data: await new Promise(done => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); }) };
      }, { doc: document_, faces: fonts });
      if (result.warnings.length > 0) { throw new Error(example.file + ': ' + result.warnings.join('; ')); }
      const png = Buffer.from(result.data.split(',')[1], 'base64');
      fs.writeFileSync(path.join(out, example.file + '.png'), png);
      fs.writeFileSync(path.join(out, example.file + '.json'), JSON.stringify({ name: example.name, category: template.category, template: example.template, document: document_ }, null, 1) + '\n');
      console.log(`${example.file.padEnd(16)} ${example.name}: ${document_.width} x ${document_.height} ${document_.unit}, ${document_.pages.length} page(s), picture ${Math.round(png.length / 1024)} KB`);
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
