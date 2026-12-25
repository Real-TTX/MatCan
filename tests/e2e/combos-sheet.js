// Contact sheets of the Schriftkombinationen of the panel Text, to LOOK at them after a change: every combination on a white page and, as the editor puts it there, on a dark one.
//
//   node combos-sheet.js [base url, default http://localhost:3043] [--out <folder>] [--only hochzeit,laden]
//
// Needs a running app (see lib.js for the accounts); writes combos-light.png and combos-dark.png.
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./lib.js');
const E = require('./editor-lib.js');

const args = process.argv.slice(2);
const val = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const outDir = path.resolve(val('--out', path.join(os.tmpdir(), 'matcan-combos')));
const only = val('--only', null);
const { base, launch, newContext, login, ensureAccounts, postJson } = lib(args);

(async () => {
  const browser = await launch();
  try {
    const accounts = await ensureAccounts(browser);
    const context = await newContext(browser, { viewport: { width: 1480, height: 900 } });
    const page = await context.newPage();
    await login(page, accounts.designer);
    const made = await E.createDesign(page, postJson, { preset: 'price-tag' });
    await E.openDesigner(page, base, made.id);
    fs.mkdirSync(outDir, { recursive: true });
    for (const [name, ground] of [['light', '#ffffff'], ['dark', '#1f2a44']]) {
      const pictures = await page.evaluate(async ({ ground, only }) => {
        const D = window.DtDesigner;
        const out = [];
        for (const combo of D.textCombos.list.filter(c => !only || only.includes(c.group))) {
          const group = D.textCombos.build(D.app, combo, 84, ground !== '#ffffff');
          D.translate(group, 50 - (group.x + group.w / 2), 40 - (group.y + group.h / 2));
          const blob = await window.DtEngine.rasterize({ schema: 2, unit: 'mm', width: 100, height: 80, pages: [{ background: { color: ground }, elements: [group] }] }, null, { type: 'image/png', dpi: 118, fonts: D.app.fonts });
          const url = await new Promise(done => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob.blob || blob); });
          out.push({ name: combo.group + ' · ' + combo.id, url });
        }
        return out;
      }, { ground, only: only && only.split(',') });
      const sheet = await (await newContext(browser, { viewport: { width: 1480, height: 900 } })).newPage();
      await sheet.setContent('<body style="margin:12px;display:grid;grid-template-columns:repeat(5,1fr);gap:12px;background:#9aa3b2;font:12px sans-serif">'
        + pictures.map(p => `<figure style="margin:0"><img style="width:100%;display:block" src="${p.url}"><figcaption>${p.name}</figcaption></figure>`).join('') + '</body>');
      await sheet.waitForTimeout(400);
      const file = path.join(outDir, `combos-${name}.png`);
      await sheet.screenshot({ path: file, fullPage: true });
      console.log(`${pictures.length} combinations: ${file}`);
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
