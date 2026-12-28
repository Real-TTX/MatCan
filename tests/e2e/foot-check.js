// Checks what the editor tells a program that draws the foot in its own window (docs/HOST.md, "The foot"), with a program that is made of a few lines in the page: the strip of pages with their pictures,
// their menus, the zoom, the snapping, the fold. Every order of the contract is carried out once. The same in English, where no German word may be left. Zero console errors are part of the result.
//
//   node foot-check.js [base url, default http://localhost:3043]
//
// Accounts: tests/e2e/test-account.json (see lib.js).
const lib = require('./lib.js');
const E = require('./editor-lib.js');

const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson } = lib(process.argv.slice(2));
const results = [];
let current = '';
const check = (name, ok, detail) => { results.push({ name: current + name, ok: !!ok, detail }); };

/** The program: window.__foot is what the page has said last, window.__order says something to it and resolves with the answer. */
function program(language) {
  const handlers = {};
  const pictures = {};
  let foot = null;
  let n = 0;
  window.DtHost = {
    version: 1, language, locale: language === 'de' ? 'de-DE' : 'en-GB', native: ['head', 'options', 'side', 'foot'],
    send: (name, value) => { if (name === 'foot') { foot = value; } if (name === 'picture') { pictures[value.name] = value; } },
    on: (name, handler) => { handlers[name] = handler; },
  };
  const wait = async fits => { for (let i = 0; i < 400 && !fits(); i++) { await new Promise(r => setTimeout(r, 15)); } };
  window.__foot = () => foot;
  window.__order = async (what, more) => { const mine = ++n; handlers.foot(JSON.stringify(Object.assign({ n: mine, do: what }, more))); await wait(() => foot.n === mine); return foot; };
  window.__picture = async name => {
    handlers.picture(name);
    await wait(() => pictures[name]);
    const p = pictures[name];
    if (!p) { return null; }
    const image = await createImageBitmap(p.blob);
    const c = document.createElement('canvas');
    c.width = image.width; c.height = image.height;
    const g = c.getContext('2d');
    g.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, scale: p.scale, mask: !!p.mask, middle: Array.from(g.getImageData(image.width / 2 | 0, image.height / 2 | 0, 1, 1).data) };
  };
}

const said = page => page.evaluate(() => window.__foot());
const order = (page, what, more) => page.evaluate(({ w, m }) => window.__order(w, m), { w: what, m: more });
async function until(page, fits, what) {
  for (let i = 0; i < 300; i++) { const now = await said(page); if (now && fits(now)) { return now; } await page.waitForTimeout(20); }
  check(what, false, JSON.stringify(await said(page)).slice(0, 400));
  return said(page);
}
const pages = page => page.evaluate(() => window.DtDesigner.app.doc.pages.map(p => p.id));
const picture = (page, name) => page.evaluate(n => window.__picture(n), name);

async function german(page) {
  current = 'one page: ';
  let now = await until(page, s => s.pages.length === 1, 'the foot');
  check('the page does not draw it', (await page.evaluate(() => document.getElementById('dt-bottom').getClientRects().length)) === 0);
  check('the design has the place of it', (await page.evaluate(() => Math.abs(document.getElementById('dt-viewport').getBoundingClientRect().bottom - window.innerHeight))) < 1);
  check('its words', Object.keys(now.words).length === 8 && Object.values(now.words).every(w => w), JSON.stringify(now.words));
  check('one page cannot be moved', now.moves === false && now.count === '1 / 1' && now.pages[0].id === now.current && now.pages[0].label === '1');
  const size = await page.evaluate(() => [window.DtDesigner.app.doc.width, window.DtDesigner.app.doc.height]);
  check('as wide as the page is', Math.abs(now.ratio - size[0] / size[1]) < 0.001, now.ratio + ' ' + size);

  current = 'pages: ';
  await order(page, 'add');
  await order(page, 'add');
  now = await said(page);
  const ids = await pages(page);
  check('two more', now.pages.length === 3 && now.current === ids[2] && now.count === '3 / 3' && now.moves, JSON.stringify(now).slice(0, 300));
  await order(page, 'page', { id: ids[0] });
  check('the first one', (await said(page)).current === ids[0] && (await page.evaluate(() => window.DtDesigner.app.pageIndex)) === 0);
  await order(page, 'move', { id: ids[0], to: 2 });
  check('it goes to the end', JSON.stringify(await pages(page)) === JSON.stringify([ids[1], ids[2], ids[0]]), JSON.stringify(await pages(page)));
  await order(page, 'move', { id: ids[0], to: 0 });
  check('and back', JSON.stringify(await pages(page)) === JSON.stringify(ids));

  current = 'pictures: ';
  now = await until(page, s => s.pages.length === 3, 'three pages');
  const first = await picture(page, now.pages[1].picture);
  check('a picture of a page', first && !first.mask && first.scale === 2 && first.height <= 112 && first.width <= 320 && Math.abs(first.width / first.height - now.ratio) < 0.05, JSON.stringify(first));
  const old = now.pages[1].picture;
  const others = [now.pages[0].picture, now.pages[2].picture];
  await page.evaluate(() => { const a = window.DtDesigner.app; a.setPage(1); a.addElement('rect', { x: 0, y: 0, w: a.doc.width, h: a.doc.height, fill: '#ff0000' }); });
  now = await until(page, s => s.pages[1].picture !== old, 'the page looks different');
  const second = await picture(page, now.pages[1].picture);
  check('the picture shows it', second && second.middle[0] > 200 && second.middle[1] < 60 && second.middle[2] < 60, JSON.stringify(second));
  check('the others keep theirs', JSON.stringify([now.pages[0].picture, now.pages[2].picture]) === JSON.stringify(others), JSON.stringify([others, now.pages.map(p => p.picture)]));

  current = 'menu of a page: ';
  now = await order(page, 'menu', { id: ids[1] });
  check('it is there', now.menu && now.menu.page === ids[1] && now.menu.items.filter(Boolean).length === 6 && (await page.locator('.mat-menu:visible, .dt-menu:visible').count()) === 0, JSON.stringify(now.menu).slice(0, 300));
  const closed = now.menu.id;
  now = await order(page, 'close', { id: closed });
  check('and closed', now.menu === null);
  await order(page, 'choose', { id: closed, at: [0] });
  check('one that has gone does nothing', (await pages(page)).length === 3);
  now = await order(page, 'menu', { id: ids[1] });
  now = await order(page, 'choose', { id: now.menu.id, at: [0] });
  check('duplicated', now.pages.length === 4 && now.menu === null, JSON.stringify(now.pages));
  now = await order(page, 'menu', { id: now.pages[3].id });
  const at = now.menu.items.findIndex(i => i && i.danger);
  now = await order(page, 'choose', { id: now.menu.id, at: [at] });
  now = await until(page, s => s.pages.length === 3 || s.off, 'deleted');
  if (now.off) { await page.locator('dialog[open] .mat-btn--danger, dialog[open] .mat-btn--primary').first().click(); now = await until(page, s => s.pages.length === 3 && !s.off, 'deleted after the question'); }
  now = await order(page, 'menu', { id: ids[0] });
  await order(page, 'choose', { id: now.menu.id, at: [1] });
  now = await until(page, s => s.off, 'the name is asked for');
  await page.locator('dialog[open] input').fill('Vorne');
  await page.locator('dialog[open] .mat-btn--primary').click();
  now = await until(page, s => !s.off && s.pages[0].label !== '1', 'the page has a name');
  check('its name', now.pages[0].label === '1 · Vorne' && now.pages[0].title === 'Seite 1: Vorne', JSON.stringify(now.pages[0]));

  current = 'zoom: ';
  await order(page, 'fit');
  now = await said(page);
  check('fits', now.zoom.fits && now.zoom.value === await page.evaluate(() => Math.round(window.DtDesigner.app.zoom * 100)), JSON.stringify(now.zoom));
  now = await order(page, 'zoom', { value: 150 });
  check('a value', now.zoom.value === 150 && !now.zoom.fits && now.zoom.min === 10 && now.zoom.max === 400, JSON.stringify(now.zoom));
  now = await order(page, 'step', { by: 1 });
  const larger = now.zoom.value;
  now = await order(page, 'step', { by: -1 });
  check('one step up and one down', larger > 150 && now.zoom.value < larger, larger + ' ' + now.zoom.value);
  now = await order(page, 'menu');
  check('its steps', now.menu && now.menu.page === null && now.menu.items.length === 8, JSON.stringify(now.menu).slice(0, 200));
  now = await order(page, 'choose', { id: now.menu.id, at: [4] });
  check('100 %', now.zoom.value === 100, JSON.stringify(now.zoom));
  await page.evaluate(() => window.DtDesigner.canvas.setZoom(0.5));
  now = await until(page, s => s.zoom.value === 50, 'the wheel in the page');

  current = 'the rest: ';
  now = await order(page, 'snap');
  check('snapping off', now.snaps === false && (await page.evaluate(() => window.DtDesigner.app.snapping)) === false);
  now = await order(page, 'snap');
  check('and on', now.snaps === true);
  const word = now.words.fold;
  now = await order(page, 'fold');
  check('folded', now.folded === true && now.words.fold !== word, now.words.fold);
  now = await order(page, 'fold');
  check('and open', now.folded === false && now.words.fold === word);
  await page.evaluate(() => window.DtDesigner.app.setBusy(true));
  now = await until(page, s => s.add === null, 'nothing can be added while the assistant works');
  const before = JSON.stringify(await pages(page));
  await order(page, 'add');
  await order(page, 'move', { id: ids[0], to: 2 });
  check('and orders for it do nothing', now.moves === false && JSON.stringify(await pages(page)) === before);
  await order(page, 'page', { id: now.pages[2].id });
  check('but one can look at another page', (await said(page)).current === now.pages[2].id);
  await page.evaluate(() => window.DtDesigner.app.setBusy(false));
}

async function english(page) {
  current = 'english: ';
  let now = await until(page, s => s.pages.length > 0, 'the foot');
  const words = [...Object.values(now.words), now.add.title, now.pages[0].title];
  now = await order(page, 'menu', { id: now.pages[0].id });
  now.menu.items.filter(Boolean).forEach(i => words.push(i.label, i.reason));
  now = await order(page, 'menu');
  now.menu.items.filter(Boolean).forEach(i => words.push(i.label));
  const left = words.filter(w => w && /[äöüßÄÖÜ„]|\b(Seite|Seiten|Zoomstufe|Einpassen|Einrasten|wählen|löschen|nach|Nach|mehr)\b/.test(w));
  check('no German word is left', words.length > 20 && !left.length, left.join(' | ') + ' (' + words.length + ' texts)');
}

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const context = await newContext(browser, { viewport: { width: 1100, height: 900 } });
  await context.addInitScript(program, 'de');
  const page = await context.newPage();
  watch(page, 'foot');
  if (!await login(page, accounts.designer)) { throw new Error('Anmeldung des Gestalters fehlgeschlagen.'); }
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
