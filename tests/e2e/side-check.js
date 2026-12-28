// Checks what the editor tells a program that draws the column at the left in its own window (docs/HOST.md, "The column"), with a program that is made of a few lines in the page. It opens every area and
// every section, compares the description with what stands in the hidden panel, presses and drags tiles, and looks at the pages above an area. A control that was added to a panel and is not described
// fails here. The same in English, where no German word may be left. Zero console errors are part of the result.
//
//   node side-check.js [base url, default http://localhost:3043]
//
// Accounts: tests/e2e/test-account.json (see lib.js).
const lib = require('./lib.js');
const E = require('./editor-lib.js');

const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson, uploadImage } = lib(process.argv.slice(2));
const results = [];
let current = '';
const check = (name, ok, detail) => { results.push({ name: current + name, ok: !!ok, detail }); };

const KINDS = ['search', 'chips', 'list', 'heading', 'back', 'button', 'hint', 'icon', 'drop', 'colours', 'tiles'];
const LOOKS = ['paper', 'icon', 'media', 'template', 'combo', 'row'];
const AREAS = ['templates', 'elements', 'uploads', 'text', 'brand'];

/** The program: window.__side is what the page has said last, window.__order says something to it and resolves with the answer. */
function program(language) {
  const handlers = {};
  const pictures = {};
  let side = null;
  let n = 0;
  window.DtHost = {
    version: 1, language, locale: language === 'de' ? 'de-DE' : 'en-GB', native: ['head', 'options', 'side'],
    send: (name, value) => { if (name === 'side') { side = value.same ? Object.assign({}, side, { n: value.n }) : value; } if (name === 'picture') { pictures[value.name] = value; } },
    on: (name, handler) => { handlers[name] = handler; },
  };
  const wait = async fits => { for (let i = 0; i < 400 && !fits(); i++) { await new Promise(r => setTimeout(r, 15)); } };
  window.__side = () => side;
  window.__order = async (what, more) => { const mine = ++n; handlers.side(JSON.stringify(Object.assign({ n: mine, do: what }, more))); await wait(() => side.n === mine); return side; };
  window.__picture = async name => { handlers.picture(name); await wait(() => pictures[name]); const p = pictures[name]; return p && p.blob ? { size: p.blob.size, type: p.blob.type, mask: !!p.mask } : null; };
}

const said = page => page.evaluate(() => window.__side());
const order = (page, what, more) => page.evaluate(({ w, m }) => window.__order(w, m), { w: what, m: more });
const count = page => page.evaluate(() => window.DtDesigner.app.elements().length);
async function until(page, fits, what) {
  for (let i = 0; i < 300; i++) { const now = await said(page); if (now && fits(now)) { return now; } await page.waitForTimeout(20); }
  check(what, false, JSON.stringify(await said(page)).slice(0, 300));
  return said(page);
}
const blocks = (now, kind) => ((now.panel && now.panel.blocks) || []).filter(b => b.kind === kind);
const area = async (page, id) => { const now = await said(page); if (now.current !== id || now.panel.back) { await order(page, 'area', { id }); } return until(page, s => s.current === id && s.panel && s.panel.blocks && s.panel.blocks.length > 1, 'the area ' + id + ' opens'); };

/** Everything of an area as it is now. */
async function lookAt(page) {
  // what the window has heard belongs to what stands in the panel
  await page.waitForTimeout(150);
  const now = await said(page);
  const list = now.panel.blocks;
  check('the page draws neither the areas nor the panel', (await page.evaluate(() => ['dt-rail', 'dt-panel'].reduce((sum, id) => sum + document.getElementById(id).getClientRects().length, 0))) === 0);
  check('the kinds are those of the contract', list.every(b => KINDS.includes(b.kind)), list.map(b => b.kind).join(','));
  check('no key comes twice', new Set(list.map(b => b.key)).size === list.length, list.map(b => b.key).join(','));
  const mute = list.filter(b => b.kind !== 'icon' && b.kind !== 'tiles' && !(b.title || b.text || b.parts || b.colours));
  check('everything has words', !mute.length, JSON.stringify(mute).slice(0, 200));
  // Whatever can be used in the panel and does not say itself what it is (D.ui.*) has to be one of these.
  const loose = await page.evaluate(() => {
    const body = document.getElementById('dt-panel-body');
    const own = el => { for (let p = el; p && p !== body; p = p.parentNode) { if (p.hidden || (p._ui && p._ui.kind !== 'tiles')) { return false; } } return true; };
    return Array.from(body.querySelectorAll('button, input, select, textarea, a[href]')).filter(own).map(el => (el.getAttribute('aria-label') || el.title || el.textContent || el.placeholder || el.tagName).trim().slice(0, 40));
  });
  const ofLists = await page.evaluate(() => Array.from(document.querySelectorAll('#dt-panel-body select')).filter(s => s._ui).length);
  const told = blocks(now, 'search').length + blocks(now, 'list').length - ofLists + blocks(now, 'back').length + blocks(now, 'button').length + blocks(now, 'heading').filter(b => b.action).length
    + blocks(now, 'hint').reduce((sum, b) => sum + b.parts.filter(p => p.link).length, 0) + blocks(now, 'colours').reduce((sum, b) => sum + b.colours.length, 0);
  check('everything that can be used is described', told === loose.length, `${told} of ${loose.length}: ${loose.join(' | ')}`);
  for (const grid of blocks(now, 'tiles')) {
    const where = `"${grid.key}": `;
    check(where + 'its look and its columns', LOOKS.includes(grid.look) && grid.columns > 0, grid.look + ' ' + grid.columns);
    check(where + 'every tile has a key, a name and a picture or an icon', grid.items.every(i => i.key && (i.title || i.label) && (i.picture || i.icon)) && new Set(grid.items.map(i => i.key)).size === grid.items.length, JSON.stringify(grid.items.find(i => !(i.picture || i.icon) || !(i.title || i.label))));
    const first = (grid.items.find(i => i.picture) || {}).picture;
    if (!first) { continue; }
    const picture = await page.evaluate(name => window.__picture(name), first);
    check(where + 'the picture comes', picture && picture.type === 'image/png' && picture.size > 60, first + ' ' + JSON.stringify(picture));
  }
  return now;
}

async function german(page) {
  const start = await until(page, s => s.panel && s.panel.blocks, 'an area is open');
  check('the areas have words and icons', start.areas.length >= 7 && start.areas.every(a => a.id && a.label && a.icon), JSON.stringify(start.areas).slice(0, 300));
  for (const id of AREAS) {
    current = id + ': ';
    await area(page, id);
    if (id !== 'brand') { await until(page, s => blocks(s, 'tiles').length > 0, 'its tiles'); }
    await lookAt(page);
  }

  current = 'elements: ';
  let now = await area(page, 'elements');
  for (const heading of blocks(now, 'heading').filter(b => b.action)) {
    current = `elements, ${heading.title}: `;
    await order(page, 'press', { key: heading.key });
    await until(page, s => blocks(s, 'back').length === 1, 'the section opens');
    await lookAt(page);
    await order(page, 'press', { key: blocks(await said(page), 'back')[0].key });
    await until(page, s => blocks(s, 'heading').length > 3, 'and goes back');
  }
  current = 'tiles: ';
  now = await area(page, 'elements');
  for (const grid of blocks(now, 'tiles')) {
    const before = await count(page);
    await order(page, 'press', { key: grid.key, item: grid.items[0].key });
    await page.waitForFunction(n => window.DtDesigner.app.elements().length > n, before, { timeout: 5000 }).catch(() => {});
    check(`"${grid.key}": a press adds it`, (await count(page)) === before + 1, grid.items[0].key);
  }
  const shapes = blocks(now, 'tiles').find(g => g.key === 'tiles:shapes');
  const middle = await page.evaluate(() => { const r = document.getElementById('dt-sheet').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const drag = (phase, x, y) => order(page, 'drag', { key: shapes.key, item: shapes.items[1].key, phase, x, y });
  const ghosts = () => page.locator('.dt-dragghost').count();
  let before = await count(page);
  await drag('start', -100, 200);
  await drag('move', middle.x, middle.y);
  check('a dragged tile hangs on the pointer', (await ghosts()) === 1);
  await drag('end', middle.x, middle.y);
  check('and is dropped', (await count(page)) === before + 1 && (await ghosts()) === 0);
  before = await count(page);
  await drag('start', -100, 200);
  await drag('move', middle.x, middle.y);
  await page.keyboard.press('Escape');
  await drag('end', middle.x, middle.y);
  check('Escape lets it go', (await count(page)) === before && (await ghosts()) === 0);

  current = 'forms: ';
  const ids = await page.evaluate(() => { const D = window.DtDesigner; const text = D.app.addElement('text', { text: 'Hallo' }); const id = typeof text === 'string' ? text : text && text.id ? text.id : D.app.sel[0]; const image = D.app.page().elements.find(e => e.type === 'image' && e.source && e.source.asset); return { text: id, image: image && image.id }; });
  for (const id of ['position', 'effects', 'adjust']) {
    await page.evaluate(({ one, el }) => { const D = window.DtDesigner; D.app.select([el]); D.panels.open(one); }, { one: id, el: id === 'adjust' ? ids.image : ids.text });
    now = await until(page, s => s.panel && s.panel.id === id && s.panel.form, id + ' is a form');
    const forgotten = await page.evaluate(() => Array.from(document.querySelectorAll('#dt-panel-body input, #dt-panel-body select')).filter(x => { for (let p = x; p && p.id !== 'dt-panel-body'; p = p.parentNode) { if (p._ui) { return false; } } return true; }).map(x => x.outerHTML.slice(0, 100)));
    check(id + ': every field is in it', now.panel.back && now.panel.form.fields.length > 2 && !forgotten.length, forgotten.join(' | '));
    await order(page, 'back');
    check(id + ': and back', !(await said(page)).panel || !(await said(page)).panel.back);
  }

  current = 'read only: ';
  await area(page, 'elements');
  await page.evaluate(() => window.DtDesigner.app.setBusy(true));
  now = await until(page, s => blocks(s, 'tiles').every(g => g.items.every(i => i.off)), 'nothing can be added while the assistant works');
  before = await count(page);
  await order(page, 'press', { key: 'tiles:shapes', item: shapes.items[0].key });
  await drag('start', -100, 200);
  await drag('end', middle.x, middle.y);
  check('and an order for it does nothing', (await count(page)) === before);
  await page.evaluate(() => window.DtDesigner.app.setBusy(false));

  current = 'pages: ';
  for (const id of ['layers', 'data', 'comments']) {
    await order(page, 'area', { id });
    now = await until(page, s => s.current === id && s.panel && s.panel.isPage, id + ' stays a page');
    check(id + ' is drawn by the page', now.panel.blocks === null && (await page.evaluate(() => document.getElementById('dt-panel').getClientRects().length)) === 1);
  }
  await order(page, 'close');
  check('closed', (await said(page)).panel === null);
}

/** Names of templates and motifs stay as they are; every other word is English. */
async function english(page) {
  current = 'english: ';
  const words = [];
  await until(page, s => s.panel && s.panel.blocks, 'an area is open');
  for (const id of AREAS) {
    const now = await area(page, id);
    now.areas.forEach(a => words.push(a.label, a.title));
    words.push(now.panel.title);
    now.panel.blocks.forEach(b => {
      words.push(b.title, b.text, b.action, b.label, b.detail);
      (b.parts || []).forEach(p => words.push(p.text));
      if (b.key.indexOf('list:') !== 0) { (b.options || []).forEach(o => words.push(o.text)); }
      if (/^tiles:(shapes|lines|frames|codes)/.test(b.key)) { b.items.forEach(i => words.push(i.title, i.label)); }
    });
  }
  const left = [...new Set(words.filter(w => w && /[äöüßÄÖÜ„]|\b(und|oder|der|die|das|den|mit|für|von|auf|Alle|Bilder|Schriften|Farben|Vorlagen|Elemente|Marke|Ebenen|Daten|Kreis|Rechteck|Linie|Rahmen|hinzufügen|anzeigen|suchen)\b/.test(w)))];
  check('no German word is left', words.length > 100 && !left.length, left.slice(0, 12).join(' | ') + ' (' + words.length + ' texts)');
}

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const context = await newContext(browser, { viewport: { width: 1100, height: 900 } });
  await context.addInitScript(program, 'de');
  const page = await context.newPage();
  watch(page, 'side');
  if (!await login(page, accounts.designer)) { throw new Error('Anmeldung des Gestalters fehlgeschlagen.'); }
  await uploadImage(page, 'spalte');
  const run = async (where, work) => { try { await E.openDesigner(where, base, (await E.createDesign(page, postJson, { preset: 'price-tag' })).id); await work(where); } catch (err) { check('ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' / ')); } };
  const other = await newContext(browser, { viewport: { width: 1100, height: 900 }, storageState: await context.storageState() });
  await other.addInitScript(program, 'en');
  // the page of a program has the English texts; this browser gets them the same way
  await other.route(/\/Designs\/\d+\/Designer/, async route => {
    const answer = await route.fetch();
    const html = (await answer.text()).replace(/(<script src="\/js\/dt-text\.js[^>]*><\/script>)/, '$1<script src="/js/dt-text.en.js"></script><script src="/js/dt-text.program.js"></script>');
    await route.fulfill({ response: answer, body: html });
  });
  const second = await other.newPage();
  watch(second, 'english');
  await run(page, german);
  await run(second, english);
  current = 'console: ';
  check('no console errors and no CSP violations', problems.length === 0, problems.slice(0, 6).join(' | '));
  await browser.close();

  let failed = 0;
  for (const r of results) {
    if (!r.ok) { failed++; }
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail ? ' – ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch(err => {
  console.error('The check stopped: ' + (err && err.stack || err));
  for (const r of results) { console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail ? ' – ' + r.detail : ''}`); }
  process.exit(1);
});
