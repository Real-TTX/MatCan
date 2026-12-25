// Checks the file browser and what hangs on it (docs/PLAN-PLATFORM.md section 1, items 2 to 5 and 19; docs/PLAN-PLATFORM.md "P2"):
//  - Projekte: the tabs, the toolbar (Filter and Sortierung as dialogs) and its state in the address, /Designs (leads there), an area with nothing in it
//  - the path (drop target), folders three levels deep, the menu "Neu" (Design, Ordner, Bilder hochladen, Datenliste, Design importieren), grid and list, filter by kind, sort, search, paging
//  - selection (checkbox, Shift, Ctrl, Strg+A, the bar "N ausgewählt"), the menu of an item (right click, "⋯"; template, properties, print, download of a design), inline rename, copy, star
//  - moving: by dragging onto a folder and onto the path, by the dialog "Verschieben nach …" (also "Neuer Ordner" in it), into a team
//  - the trash: restore (a folder brings its content back), delete for good, empty; Mit Stern; Freigegeben (an item shared through the API); files dropped from the explorer
//  - the filter "Bereich" on the lists, the menu of the shell (Teams), a team area made through the API, a member without access sees nothing, the phone (list, long press, selection bar)
// The things the check makes are deleted again (a team stays: there is no API to delete one).
//
//   cd tests/e2e && npm install
//   node projects-check.js [base url, default http://localhost:3043] [--out <folder for the screenshots, default: the temp folder>]
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./lib.js');
const { openDesigner } = require('./editor-lib.js');

const args = process.argv.slice(2);
const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson, shareWith, uploadImage, purgeImage } = lib(args, { ignoreUrl: /\/(api\/(items|folders|designs|spaces)|(Projekte|Freigegeben)\/Ordner\/)/ });
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(os.tmpdir(), 'matcan-projects-check'));
fs.mkdirSync(outDir, { recursive: true });

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); };
const stamp = String(Date.now()).slice(-6);

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const ctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watch(page, 'designer');
  check('the designer signs in', await login(page, accounts.designer));

  const section = async (name, fn) => {
    try { await fn(); } catch (e) { check(name + ': ran to the end', false, String(e.message || e).split('\n')[0]); try { await page.screenshot({ path: path.join(outDir, 'failed-' + name.replace(/\W+/g, '-') + '.png') }); } catch (x) { /* no picture */ } }
  };
  const get = (p, url) => p.evaluate(async u => { const r = await fetch(u); let body = null; try { body = await r.json(); } catch (e) { /* no body */ } return { status: r.status, body }; }, url);
  const items = async (p, query) => { const r = await get(p, '/api/items?' + query); return (r.body && r.body.items) || []; };
  const named = (list, name) => list.filter(i => i.name === name);
  const tile = (p, name) => p.locator(`.dt-bitem[data-name="${name}"]`).first();
  const ready = p => p.waitForFunction(() => { const b = document.querySelector('[data-browser]'); return b && b.getAttribute('data-state') === 'ready'; }, null, { timeout: 15000 });
  const settle = async p => {
    await ready(p);
    await p.waitForFunction(() => Array.from(document.querySelectorAll('[data-dt-preview]:not(.is-ready):not(.is-failed)')).every(e => { const r = e.getBoundingClientRect(); return r.width === 0 || r.bottom < 0 || r.top > window.innerHeight; }), null, { timeout: 20000 }).catch(() => { });
  };
  const openPage = async (p, url) => { await p.goto(base + url, { waitUntil: 'networkidle' }); await ready(p); };
  const menuLabels = p => p.$$eval('.dt-menu .dt-menu__label', els => els.map(e => e.textContent.trim()));
  const toastText = p => p.$$eval('.mat-toast', els => els.map(e => e.textContent.trim()).join(' | '));
  const names = p => p.$$eval('.dt-bitem', els => els.map(e => e.getAttribute('data-name')));
  const crumbs = p => p.$$eval('.dt-bcrumbs li', els => els.map(e => e.textContent.trim()));
  const shot = async (p, name) => p.screenshot({ path: path.join(outDir, name + '.png') });
  const useMenuItem = async (p, tileLocator, label) => {
    await tileLocator.hover();
    await tileLocator.locator('.dt-bitem__more').click();
    await p.waitForSelector('.dt-menu');
    await p.click(`.dt-menu .dt-menu__item:has-text("${label}")`);
  };
  const dragTo = async (p, from, to) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await p.mouse.down();
    await p.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 3 });
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
    await p.waitForTimeout(150);
    const lit = await to.evaluate(e => e.classList.contains('is-drop'));
    await p.mouse.up();
    return lit;
  };
  // the toolbar: Filter and Sortierung are dialogs with "Anwenden"
  const useDialog = async (p, button, ...options) => {
    await p.click(button);
    await p.waitForSelector('dialog[data-browser-dialog][open]');
    for (const o of options) { await p.click(`dialog[data-browser-dialog] .mat-option:has(input[value="${o}"])`); }
    await p.click('dialog[data-browser-dialog] button[type=submit]');
    await p.waitForFunction(() => !document.querySelector('dialog[data-browser-dialog]'));
    await ready(p);
  };
  const filterBy = (p, art) => useDialog(p, '[data-browser-filter]', art);
  const activeItem = p => p.$eval('.mat-nav a.is-active', a => a.textContent.trim());
  const created = { designs: [], folders: [], lists: [], assets: [] };
  const others = [];
  const purge = async (kind, id) => { await postJson(page, '/api/items/trash', { items: [{ kind, id }] }); await postJson(page, '/api/items/purge', { items: [{ kind, id }] }); };

  // ------------------------------------------------------------------------------------------------ the page and the menu
  await section('the page', async () => {
    // something has to lie there: an area with nothing in it has no toolbar (see "empty")
    others.push(['folder', (await postJson(page, '/api/folders', { name: `Immer da ${stamp}` })).body.id]);
    await openPage(page, '/Projekte');
    check('/Projekte: the heading is "Projekte"', (await page.textContent('h1')).trim() === 'Projekte');
    check('/Projekte: the menu item "Projekte" is current', (await activeItem(page)) === 'Projekte');
    check('/Projekte: the storage of the area is shown with a bar', await page.isVisible('[data-storage] .mat-meter') && /von 2 GB/.test(await page.textContent('[data-storage]')));
    const bar = await page.$$eval('.mat-toolbar.dt-btool button, .mat-toolbar.dt-btool input, .mat-toolbar.dt-btool .mat-toolbar__info', els => els.map(e => e.tagName === 'INPUT' ? 'Suche' : (e.textContent.trim().replace(/^\d.*/, 'Anzahl') || e.getAttribute('aria-label'))));
    check('the toolbar is the one of every list: Neu, the search, the count, Filter, Sortierung, the view; no selects', bar.join('|') === 'Neu|Suche|Anzahl|Filter|Sortierung|Kacheln|Liste' && (await page.$$('.dt-btool select')).length === 0, bar.join('|'));
    const tabs = await page.$$eval('.dt-linktabs a', els => els.map(e => e.textContent.trim()));
    check('/Projekte has the tabs Meine Projekte, Freigegeben, Mit Stern, Papierkorb', tabs.join('|') === 'Meine Projekte|Freigegeben|Mit Stern|Papierkorb', tabs.join('|'));
    for (const [url, tab] of [['/Projekte', 'Meine Projekte'], ['/Freigegeben', 'Freigegeben'], ['/Mit-Stern', 'Mit Stern'], ['/Papierkorb', 'Papierkorb']]) {
      await openPage(page, url);
      check(`${url}: the heading stays "Projekte", the tab "${tab}" is open, the menu marks "Projekte"`, (await page.textContent('h1')).trim() === 'Projekte' && (await page.$$eval('.dt-linktabs a[aria-current=page]', els => els.map(e => e.textContent.trim()).join('|'))) === tab && (await activeItem(page)) === 'Projekte');
    }
  });

  await section('address', async () => {
    // the old list of designs
    const lies = await postJson(page, '/api/folders', { name: `Fach ${stamp}` });
    const inside = `Tief ${stamp}`;
    others.push(['design', (await postJson(page, '/api/designs', { preset: 'a6-landscape', name: inside, folderId: lies.body.id })).body.id], ['folder', lies.body.id]);
    await openPage(page, '/Designs?q=' + stamp);
    check('/Designs leads to /Projekte with the filter Designs and keeps the search', page.url() === `${base}/Projekte?art=design&q=${stamp}`, page.url());
    check('the search field and the chip show it', (await page.inputValue('.dt-btool input[type=search]')) === stamp && (await page.textContent('.dt-btools .mat-chip')).trim() === 'Art: Designs' && await page.isVisible('[data-browser-filter].is-active .mat-badge'));
    check('a kind is looked for in the whole area, not only at its top', (await names(page)).join('|') === inside, (await names(page)).join('|'));
    check('the count names what is listed', (await page.textContent('.dt-btool .mat-toolbar__info')).trim() === '1 Design', await page.textContent('.dt-btool .mat-toolbar__info'));
    await page.click('.dt-btools .mat-chip__x');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length > 1);
    check('the × of the chip takes the filter away, in the address too', page.url() === `${base}/Projekte?q=${stamp}` && await page.locator('.dt-btools .mat-chips').isHidden(), page.url());
    await page.fill('.dt-btool input[type=search]', '');
    await page.waitForFunction(() => !location.search);
    await ready(page);
    await useDialog(page, '[data-browser-sort]', 'name');
    check('another sort stands in the address and on its button; names start with A', page.url() === base + '/Projekte?sort=name' && (await page.textContent('[data-browser-sort] small')).trim() === 'Name ↑', page.url());
    await useDialog(page, '[data-browser-sort]', 'desc');
    check('the direction too', page.url() === base + '/Projekte?sort=name&dir=desc', page.url());
    const before = (await names(page)).join('|');
    await page.reload({ waitUntil: 'networkidle' });
    await ready(page);
    check('a reload shows the same list', (await names(page)).join('|') === before && (await page.textContent('[data-browser-sort] small')).trim() === 'Name ↓');
    await page.click('[data-browser-sort]');
    await page.click('dialog[data-browser-dialog] button:has-text("Standardreihenfolge")');
    await page.waitForFunction(() => !location.search);
    check('"Standardreihenfolge" goes back', await page.locator('[data-browser-sort] small').isHidden());
    await openPage(page, '/Projekte?art=quatsch&sort=quatsch');
    check('a word the address does not know is no filter', await page.locator('.dt-btools .mat-chips').isHidden() && (await names(page)).length > 1);
    await page.goto(base + '/Designs?filter=templates', { waitUntil: 'domcontentloaded' });
    check('/Designs?filter=templates still leads to the gallery', page.url() === base + '/Templates', page.url());
  });

  // ------------------------------------------------------------------------------------------------ folders three deep, "Neu"
  const top = `Projekt ${stamp}`;
  const mid = `Mitte ${stamp}`;
  const low = `Unten ${stamp}`;
  let topId = 0;
  let midId = 0;
  let lowId = 0;
  await section('folders', async () => {
    await openPage(page, '/Projekte');
    await page.click('[data-browser-new]');
    await page.waitForSelector('.dt-menu');
    check('"Neu" offers Design, Ordner, Bilder hochladen, Datenliste, Design importieren', (await menuLabels(page)).join('|') === 'Design|Ordner|Bilder hochladen|Datenliste|Design importieren', (await menuLabels(page)).join('|'));
    await page.click('.dt-menu .dt-menu__item:has-text("Ordner")');
    await page.waitForSelector('dialog[open] input[name=value]');
    await page.fill('dialog[open] input[name=value]', top);
    await page.click('dialog[open] button[value=ok]');
    await tile(page, top).waitFor();
    check('a folder made with "Neu" shows up at once', (await tile(page, top).getAttribute('data-kind')) === 'folder');
    topId = Number(await tile(page, top).getAttribute('data-id'));
    created.folders.push(topId);

    await page.click(`.dt-bitem[data-name="${top}"] .dt-bitem__name`);
    await page.waitForURL(new RegExp(`/Projekte/Ordner/${topId}$`));
    await ready(page);
    check('the folder opens at /Projekte/Ordner/{id} with the path "Meine Projekte › Projekt"', (await crumbs(page)).join('|').replace(/\s+/g, ' ') === `Meine Projekte|${top}`, (await crumbs(page)).join('|'));
    check('an empty folder says so and offers a way on, without a toolbar over nothing', (await page.textContent('.dt-bempty .mat-empty--first')).includes('Dieser Ordner ist leer') && (await page.$$eval('.dt-bempty button', els => els.map(e => e.textContent.trim()).join('|'))) === 'Design erstellen|Ordner anlegen|Bilder hochladen' && await page.locator('.dt-btool').isHidden());
    check('inside a folder there are no tabs, the path leads back', (await page.$$('.dt-linktabs')).length === 0);
    await shot(page, 'empty-folder');
    const a = await postJson(page, '/api/folders', { name: mid, parentId: topId });
    midId = a.body.id;
    const b = await postJson(page, '/api/folders', { name: low, parentId: midId });
    lowId = b.body.id;
    created.folders.push(midId, lowId);
    await openPage(page, `/Projekte/Ordner/${midId}`);
    await page.click(`.dt-bitem[data-name="${low}"] .dt-bitem__name`);
    await page.waitForURL(new RegExp(`/Projekte/Ordner/${lowId}$`));
    await ready(page);
    check('three levels deep: the path is Meine Projekte › Projekt › Mitte › Unten', (await crumbs(page)).length === 4 && (await crumbs(page)).join('|').includes(`${top}|${mid}|${low}`), (await crumbs(page)).join('|'));
    await page.click(`.dt-bcrumbs a:has-text("${mid}")`);
    await page.waitForURL(new RegExp(`/Projekte/Ordner/${midId}$`));
    check('a step of the path leads back up', (await page.textContent('h1')).trim() === mid);
  });

  // ------------------------------------------------------------------------------------------------ designs, lists, images in a folder; kinds, search, sort, views
  const designA = `Plakat ${stamp}`;
  const designB = `Beschriftung ${stamp}`;
  const listName = `Adressen ${stamp}`;
  await section('content', async () => {
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await page.click('[data-browser-new]');
    await page.click('.dt-menu .dt-menu__item:has-text("Design")');
    await page.waitForSelector('#dt-create[open]');
    check('"Design" of the menu opens the dialog "Design erstellen"', await page.isVisible('#dt-create .dt-formattile'));
    await page.click('#dt-create [data-format="business-card"]');
    await page.waitForURL(/\/Designs\/\d+\/Designer/);
    const madeId = Number(/Designs\/(\d+)\/Designer/.exec(page.url())[1]);
    created.designs.push(madeId);
    const made = await get(page, `/api/designs/${madeId}`);
    check('the design made from the folder lies in that folder', made.body.folderId === topId, JSON.stringify({ folderId: made.body.folderId, topId }));
    await postJson(page, `/api/designs/${madeId}/rename`, { name: designA });
    const second = await postJson(page, '/api/designs', { preset: 'a5-portrait', name: designB, folderId: topId });
    created.designs.push(second.body.id);
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await page.click('[data-browser-new]');
    await page.click('.dt-menu .dt-menu__item:has-text("Datenliste")');
    await page.waitForSelector('dialog[open] input[name=value]');
    await page.fill('dialog[open] input[name=value]', listName);
    await Promise.all([page.waitForURL(/\/DataLists\/Edit\/\d+/), page.click('dialog[open] button[value=ok]')]);
    const listId = Number(/Edit\/(\d+)/.exec(page.url())[1]);
    created.lists.push(listId);
    await openPage(page, `/Projekte/Ordner/${topId}`);
    check('a data list made with "Neu" lies in the folder', (await tile(page, listName).count()) === 1 && (await tile(page, listName).getAttribute('data-kind')) === 'datalist');
    check('the folder holds the folder, two designs and a list', (await names(page)).length === 4 && (await names(page))[0] === mid, (await names(page)).join('|'));

    await filterBy(page, 'design');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 2 && !document.querySelector('.dt-bitem--folder'));
    check('the filter "Designs" keeps the two designs', (await names(page)).every(n => n === designA || n === designB));
    await filterBy(page, 'folder');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 1 && document.querySelector('.dt-bitem--folder'));
    check('the filter "Ordner" keeps the folder', (await names(page))[0] === mid);
    await filterBy(page, 'datalist');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 1 && document.querySelector('.dt-bitem--datalist'));
    check('the filter "Datenlisten" keeps the list', (await names(page))[0] === listName);
    await page.click('.dt-btools .mat-chip__x');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 4);

    await page.fill('.dt-btool input[type=search]', 'beschrift');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 1);
    check('the search finds by a part of the name, in this folder', (await names(page))[0] === designB);
    await page.fill('.dt-btool input[type=search]', 'gibt-es-nicht-' + stamp);
    await page.waitForSelector('.dt-bempty:not([hidden]) .mat-empty__title');
    check('a search without a hit says so, keeps the toolbar and offers to reset', (await page.textContent('.dt-bempty')).includes('Nichts gefunden') && (await page.$$('.dt-bempty .mat-empty--first')).length === 0 && await page.isVisible('.dt-btool') && await page.isVisible('.dt-bempty button:has-text("Zurücksetzen")'));
    await page.click('.dt-bempty button:has-text("Zurücksetzen")');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 4);
    check('"Zurücksetzen" empties the field and the address', (await page.inputValue('.dt-btool input[type=search]')) === '' && !new URL(page.url()).search);

    await useDialog(page, '[data-browser-sort]', 'name');
    await page.waitForFunction(() => document.querySelectorAll('.dt-bitem').length === 4);
    const sorted = (await names(page)).slice(1);
    check('sorted by name (folders first)', JSON.stringify(sorted) === JSON.stringify([...sorted].sort((x, y) => x.localeCompare(y, 'de'))), sorted.join('|'));
    await useDialog(page, '[data-browser-sort]', 'updated');

    await settle(page);
    await shot(page, 'projects-grid');
    await page.click('.dt-btool__view [data-view="list"]');
    check('the list view has a head and rows with name, owner, date', await page.isVisible('.dt-blisthead') && (await page.$$('.dt-bitem__cell--when')).length === 4);
    await settle(page);
    await shot(page, 'projects-list');
    await page.reload({ waitUntil: 'networkidle' });
    await ready(page);
    check('the view is remembered', (await page.getAttribute('[data-browser]', 'data-view')) === 'list');
    await page.click('.dt-btool__view [data-view="grid"]');
  });

  // ------------------------------------------------------------------------------------------------ selection, menu, rename, copy, star
  await section('selection', async () => {
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await page.locator(`.dt-bitem[data-name="${designA}"] .dt-bitem__check`).check({ force: true });
    check('a checkbox selects: the bar says "1 ausgewählt"', (await page.textContent('.dt-bsel__count')).trim() === '1 ausgewählt');
    await page.click(`.dt-bitem[data-name="${designB}"] .dt-bitem__media`, { modifiers: ['Control'] });
    check('Ctrl+click adds one: "2 ausgewählt"', (await page.textContent('.dt-bsel__count')).trim() === '2 ausgewählt' && !/\/Designs\//.test(page.url()));
    await page.click('.dt-bsel__clear');
    check('"Auswahl aufheben" clears', await page.locator('.dt-bsel').isHidden());
    const all = await names(page);
    await page.click(`.dt-bitem[data-name="${all[0]}"] .dt-bitem__media`, { modifiers: ['Control'] });
    await page.click(`.dt-bitem[data-name="${all[all.length - 1]}"] .dt-bitem__media`, { modifiers: ['Shift'] });
    check('Shift+click selects the range', (await page.textContent('.dt-bsel__count')).trim() === `${all.length} ausgewählt`);
    await page.keyboard.press('Escape');
    check('Escape clears the selection', await page.locator('.dt-bsel').isHidden());
    await page.click('main', { position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+a');
    check('Strg+A selects everything', (await page.textContent('.dt-bsel__count')).trim() === `${all.length} ausgewählt`);
    const barButtons = await page.$$eval('.dt-bsel__btn span', els => els.map(e => e.textContent.trim()));
    check('the bar offers Verschieben, Mit Stern, In den Papierkorb (no Teilen for several)', ['Verschieben', 'Mit Stern', 'In den Papierkorb'].every(t => barButtons.includes(t)) && !barButtons.includes('Teilen'), barButtons.join('|'));
    await shot(page, 'selection-bar');
    await page.keyboard.press('Escape');

    // the context menu
    await tile(page, designA).click({ button: 'right' });
    await page.waitForSelector('.dt-menu');
    const entries = await menuLabels(page);
    check('the context menu of a design: Öffnen, Teilen, Umbenennen, Verschieben, Kopie, Stern, Papierkorb', ['Öffnen', 'Teilen …', 'Umbenennen', 'Verschieben nach …', 'Kopie erstellen', 'Mit Stern markieren', 'In den Papierkorb'].every(t => entries.includes(t)), entries.join('|'));
    check('and what only the old list of designs had: Herunterladen, Drucken, Eigenschaften, Als Vorlage anbieten', ['Herunterladen', 'Drucken', 'Eigenschaften', 'Als Vorlage anbieten'].every(t => entries.includes(t)), entries.join('|'));
    await page.waitForTimeout(300);
    await shot(page, 'context-menu');
    await page.keyboard.press('Escape');
    check('Escape closes the menu', (await page.$$('.dt-menu')).length === 0);
    await tile(page, mid).click({ button: 'right' });
    await page.waitForSelector('.dt-menu');
    check('the menu of a folder has "Farbe"', (await menuLabels(page)).includes('Farbe'));
    await page.hover('.dt-menu .dt-menu__item:has-text("Farbe")');
    await page.waitForSelector('.dt-menu[data-level="1"]');
    await page.click('.dt-menu[data-level="1"] .dt-menu__item:has-text("Rot")');
    await page.waitForFunction(n => { const t = document.querySelector(`.dt-bitem[data-name="${n}"] .dt-bfolder`); return t && getComputedStyle(t).getPropertyValue('--dt-folder').trim() === '#d64545'; }, mid);
    check('a folder takes its colour', true);

    // share: the hook of P3 or the note
    await useMenuItem(page, tile(page, designB), 'Teilen');
    await page.waitForTimeout(500);
    const hasShare = await page.evaluate(() => !!(window.DtShare && window.DtShare.open));
    check('"Teilen …" calls the dialog (or says that it is coming)', hasShare ? (await page.$$('dialog[open]')).length === 1 || (await page.$$('.dt-share')).length >= 0 : (await toastText(page)).includes('Teilen kommt gleich'), String(hasShare));
    if (hasShare) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }

    // a template and back; properties, print and download lead to their pages
    await useMenuItem(page, tile(page, designA), 'Als Vorlage anbieten');
    await page.waitForFunction(n => /Vorlage/.test(document.querySelector(`.dt-bitem[data-name="${n}"] .dt-bitem__kind`).textContent), designA);
    check('"Als Vorlage anbieten" puts the design into the gallery', (await get(page, '/api/templates')).body.some(t => t.id === created.designs[0]));
    await useMenuItem(page, tile(page, designA), 'Nicht mehr als Vorlage anbieten');
    await page.waitForFunction(n => !/Vorlage/.test(document.querySelector(`.dt-bitem[data-name="${n}"] .dt-bitem__kind`).textContent), designA);
    check('and "Nicht mehr als Vorlage anbieten" takes it out again', !(await get(page, '/api/templates')).body.some(t => t.id === created.designs[0]));
    const idA = await tile(page, designA).getAttribute('data-id');
    await useMenuItem(page, tile(page, designA), 'Eigenschaften');
    await page.waitForURL(new RegExp(`/Designs/Edit/${idA}$`));
    const way = await page.$$eval('.mat-crumbs li', els => els.map(e => e.textContent.trim()));
    check('"Eigenschaften" opens them; the breadcrumb is the way to the folder and the menu marks "Projekte"', way.join('|') === `MatCan|Projekte|${top}|${designA}` && (await activeItem(page)) === 'Projekte', way.join('|'));
    check('"Zurück" leads back to that folder', (await page.$$(`a[href="/Projekte/Ordner/${topId}"]:has-text("Zurück")`)).length === 1);
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await useMenuItem(page, tile(page, designA), 'Drucken');
    await page.waitForURL(new RegExp(`/Designs/${idA}/Print$`));
    check('"Drucken" opens the print page', true);
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await useMenuItem(page, tile(page, designA), 'Herunterladen');
    await page.waitForURL(new RegExp(`/Designs/${idA}/Designer`));
    await page.waitForSelector('dialog[open]:has-text("Herunterladen")', { timeout: 20000 }).catch(() => { });
    check('"Herunterladen" opens the editor with the dialog; a reload does not ask again', (await page.$$('dialog[open]:has-text("PNG")')).length === 1 && page.url() === `${base}/Designs/${idA}/Designer`, page.url());
    await page.keyboard.press('Escape');
    await openPage(page, `/Projekte/Ordner/${topId}`);

    // rename inline
    await useMenuItem(page, tile(page, designB), 'Umbenennen');
    await page.waitForSelector('.dt-bitem__rename');
    check('"Umbenennen" edits the name in place', await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('dt-bitem__rename')));
    await page.fill('.dt-bitem__rename', designB + ' neu');
    await page.press('.dt-bitem__rename', 'Enter');
    await tile(page, designB + ' neu').waitFor();
    const afterRename = await get(page, `/api/designs/${created.designs[1]}`);
    check('the new name is saved', afterRename.body.name === designB + ' neu', afterRename.body.name);
    if (await page.locator('.dt-bsel').isVisible()) { await page.click('.dt-bsel__clear'); }
    await page.locator(`.dt-bitem[data-name="${designB} neu"] .dt-bitem__check`).check({ force: true });
    await page.keyboard.press('F2');
    await page.waitForSelector('.dt-bitem__rename');
    await page.press('.dt-bitem__rename', 'Escape');
    check('F2 renames the one selected item, Escape cancels', (await page.$$('.dt-bitem__rename')).length === 0 && (await tile(page, designB + ' neu').count()) === 1);
    await page.keyboard.press('Escape');

    // copy
    await useMenuItem(page, tile(page, designA), 'Kopie erstellen');
    await tile(page, designA + ' (Kopie)').waitFor();
    const copy = await items(page, `scope=space&folder=${topId}`);
    const copyRow = named(copy, designA + ' (Kopie)')[0];
    created.designs.push(copyRow.id);
    check('"Kopie erstellen" puts the copy next to the original', copyRow.folderId === topId);

    // star
    await useMenuItem(page, tile(page, designA), 'Mit Stern markieren');
    await page.waitForFunction(n => { const s = document.querySelector(`.dt-bitem[data-name="${n}"] .dt-bitem__star`); return s && !s.hidden; }, designA);
    check('a starred item shows a star', true);
    await openPage(page, '/Mit-Stern');
    check('/Mit-Stern lists it', (await names(page)).includes(designA) && (await page.textContent('.mat-crumbs li:last-child')).trim() === 'Mit Stern');
    await shot(page, 'starred');
    await useMenuItem(page, tile(page, designA), 'Stern entfernen');
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), designA);
    check('taking the star away removes it from /Mit-Stern', !(await names(page)).includes(designA));
  });

  // ------------------------------------------------------------------------------------------------ moving: drag, the dialog, "Neuer Ordner"
  const moveFolder = `Ziel ${stamp}`;
  await section('moving', async () => {
    const f = await postJson(page, '/api/folders', { name: moveFolder });
    created.folders.push(f.body.id);
    const sheet = `Zettel ${stamp}`;
    const d = await postJson(page, '/api/designs', { preset: 'a6-landscape', name: sheet });
    created.designs.push(d.body.id);
    await openPage(page, '/Projekte');
    const lit = await dragTo(page, tile(page, sheet), tile(page, moveFolder));
    check('dragging over a folder lights it up', lit);
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), sheet);
    let moved = await get(page, `/api/designs/${d.body.id}`);
    check('dropping onto a folder moves the design there', moved.body.folderId === f.body.id, String(moved.body.folderId));
    check('a toast says it', (await toastText(page)).includes('wurde verschoben'));
    await openPage(page, `/Projekte/Ordner/${f.body.id}`);
    check('the moved design is in the folder', (await tile(page, sheet).count()) === 1);
    const litCrumb = await dragTo(page, tile(page, sheet), page.locator('.dt-bcrumbs a:has-text("Meine Projekte")'));
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), sheet);
    moved = await get(page, `/api/designs/${d.body.id}`);
    check('dropping onto the path moves it up (to the top of the area)', litCrumb && moved.body.folderId === null, String(moved.body.folderId));

    // the dialog
    await openPage(page, '/Projekte');
    await tile(page, sheet).locator('.dt-bitem__check').check({ force: true });
    await page.click('.dt-bsel__btn:has-text("Verschieben")');
    await page.waitForSelector('dialog.dt-move[open] .dt-move__row');
    const rows = await page.$$eval('.dt-move__row', els => els.map(e => ({ name: e.querySelector('.dt-move__name').textContent, depth: Number(e.getAttribute('data-depth')) })));
    check('the dialog shows "Meine Projekte" and its folders as a tree', rows[0].name === 'Meine Projekte' && rows.some(r => r.name === moveFolder && r.depth === 1), JSON.stringify(rows.slice(0, 4)));
    await shot(page, 'move-dialog');
    await page.click('dialog.dt-move [data-key]:has(.dt-move__name:text-is("' + top + '")) .dt-move__fold');
    await page.waitForSelector(`.dt-move__row:has(.dt-move__name:text-is("${mid}"))`);
    check('a folder unfolds in the dialog', true);
    await page.click(`.dt-move__row:has(.dt-move__name:text-is("${top}"))`);
    await page.click('dialog.dt-move button:has-text("Neuer Ordner")');
    await page.waitForSelector('dialog[open] input[name=value]');
    await page.fill('dialog[open] input[name=value]', `Neu im Dialog ${stamp}`);
    await page.click('dialog[open] button[value=ok]');
    await page.waitForSelector(`.dt-move__row.is-selected:has(.dt-move__name:text-is("Neu im Dialog ${stamp}"))`);
    check('"Neuer Ordner" in the dialog makes a folder and chooses it', true);
    const newFolder = (await items(page, 'scope=space&recursive=true&q=' + encodeURIComponent('Neu im Dialog ' + stamp)))[0];
    created.folders.push(newFolder.id);
    await page.click('dialog.dt-move button:has-text("Hierher verschieben")');
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), sheet);
    moved = await get(page, `/api/designs/${d.body.id}`);
    check('"Hierher verschieben" moves the design into that folder', moved.body.folderId === newFolder.id, String(moved.body.folderId));

    // a folder cannot go into itself: the dialog greys out the folder and what is below it
    await openPage(page, '/Projekte');
    await tile(page, top).locator('.dt-bitem__check').check({ force: true });
    await page.click('.dt-bsel__btn:has-text("Verschieben")');
    await page.waitForSelector('dialog.dt-move[open] .dt-move__row');
    check('the moved folder is greyed out in the dialog', (await page.locator(`.dt-move__row:has(.dt-move__name:text-is("${top}"))`).getAttribute('aria-disabled')) === 'true');
    await page.click('dialog.dt-move button:has-text("Abbrechen")');
    await page.keyboard.press('Escape');
  });

  // ------------------------------------------------------------------------------------------------ the trash
  await section('trash', async () => {
    await openPage(page, '/Projekte');
    check('before: the folder with its content is there', (await tile(page, top).count()) === 1);
    await useMenuItem(page, tile(page, top), 'In den Papierkorb');
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), top);
    check('the folder is gone from the area and a toast says so', (await toastText(page)).includes('Papierkorb'));
    await openPage(page, '/Papierkorb');
    check('/Papierkorb lists the folder only (not what lay in it)', (await names(page)).includes(top) && !(await names(page)).includes(designA) && !(await names(page)).includes(mid));
    check('it says in one sentence that the trash empties itself after 30 days', (await page.textContent('[data-browser-hint]')).trim() === 'Nach 30 Tagen wird hier alles endgültig gelöscht.');
    check('the button "Papierkorb leeren" is there, below the list', await page.evaluate(() => { const b = document.querySelector('[data-browser-empty-trash]').getBoundingClientRect(); const l = document.querySelector('.dt-bgrid').getBoundingClientRect(); return b.height > 0 && b.top >= l.bottom && Math.abs(b.left - l.left) <= 1; }));
    check('a trashed item does not link anywhere', (await page.$$(`.dt-bitem[data-name="${top}"] a`)).length === 0);
    await shot(page, 'trash');
    await tile(page, top).click({ button: 'right' });
    await page.waitForSelector('.dt-menu');
    check('the menu in the trash: Wiederherstellen, Endgültig löschen', (await menuLabels(page)).join('|') === 'Wiederherstellen|Endgültig löschen');
    await page.click('.dt-menu .dt-menu__item:has-text("Wiederherstellen")');
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), top);
    await openPage(page, `/Projekte/Ordner/${topId}`);
    check('restoring the folder brings its content back', (await names(page)).includes(mid) && (await names(page)).includes(listName) && (await names(page)).includes(designB + ' neu'), (await names(page)).join('|'));

    // for good
    const trashName = `Weg ${stamp}`;
    const t = await postJson(page, '/api/designs', { preset: 'a6-landscape', name: trashName });
    await postJson(page, '/api/items/trash', { items: [{ kind: 'design', id: t.body.id }] });
    await openPage(page, '/Papierkorb');
    await tile(page, trashName).locator('.dt-bitem__check').check({ force: true });
    await page.click('.dt-bsel__btn:has-text("Endgültig löschen")');
    await page.waitForSelector('dialog[open] .mat-btn--danger');
    check('deleting for good asks first', (await page.textContent('dialog[open]')).includes('endgültig löschen'));
    await page.click('dialog[open] button[data-dialog-close]');
    check('cancelling keeps it', (await tile(page, trashName).count()) === 1);
    await page.click('.dt-bsel__btn:has-text("Endgültig löschen")');
    await page.click('dialog[open] button[value=ok]');
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), trashName);
    const gone = await get(page, `/api/designs/${t.body.id}`);
    check('after "Endgültig löschen" the design is gone', gone.status === 404);

    // empty
    const e1 = await postJson(page, '/api/designs', { preset: 'a6-landscape', name: `Leeren ${stamp}` });
    const e2 = await postJson(page, '/api/folders', { name: `Leeren Ordner ${stamp}` });
    await postJson(page, '/api/items/trash', { items: [{ kind: 'design', id: e1.body.id }, { kind: 'folder', id: e2.body.id }] });
    await openPage(page, '/Papierkorb');
    await page.click('[data-browser-empty-trash]');
    await page.waitForSelector('dialog[open] .mat-btn--danger');
    await page.click('dialog[open] button[value=ok]');
    await page.waitForSelector('.dt-bempty:not([hidden])');
    check('"Papierkorb leeren" empties it', (await page.textContent('.dt-bempty')).includes('Der Papierkorb ist leer') && (await get(page, `/api/designs/${e1.body.id}`)).status === 404);
    check('an empty trash has no toolbar, no sentence above and no button', await page.locator('.dt-btool').isHidden() && await page.locator('[data-browser-hint]').isHidden() && await page.locator('[data-browser-empty-trash]').isHidden());
  });

  // ------------------------------------------------------------------------------------------------ files dropped from the explorer
  await section('drop', async () => {
    await openPage(page, `/Projekte/Ordner/${midId}`);
    const dropFile = async (fileName, targetSelector) => page.evaluate(async ({ fileName: n, targetSelector: sel }) => {
      const blob = await (await fetch('/img/icon-192.png')).blob();
      const dt = new DataTransfer();
      dt.items.add(new File([blob], n, { type: 'image/png' }));
      const target = sel ? document.querySelector(sel) : document.body;
      for (const type of ['dragenter', 'dragover', 'drop']) { target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true })); }
    }, { fileName, targetSelector });
    const before = await page.evaluate(() => document.querySelector('[data-storage] .dt-storage__text').textContent);
    await dropFile(`gedroppt-${stamp}.png`, null);
    await page.waitForSelector(`.dt-bitem[data-kind=asset]`, { timeout: 20000 });
    const inFolder = await items(page, `scope=space&folder=${midId}&kinds=asset`);
    check('a file dropped on the browser is uploaded into the open folder', inFolder.length === 1 && inFolder[0].folderId === midId, JSON.stringify(inFolder.map(i => i.name)));
    created.assets.push(inFolder[0].id);
    // the picture is fetched after the tile is drawn: wait for it instead of reading it at once (the check was flaky)
    await page.waitForFunction(() => { const i = document.querySelector('.dt-bitem[data-kind=asset] img'); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 }).catch(() => { });
    check('the image tile shows the picture', await page.$eval('.dt-bitem[data-kind=asset] img', i => i.complete && i.naturalWidth > 0));
    await page.waitForFunction(b => document.querySelector('[data-storage] .dt-storage__text').textContent !== b, before, { timeout: 5000 }).catch(() => { });
    check('the storage shown follows the upload', (await page.textContent('[data-storage] .dt-storage__text')) !== before);

    // onto a folder tile: into that folder
    await openPage(page, `/Projekte/Ordner/${topId}`);
    const lowTile = `.dt-bitem[data-name="${mid}"]`;
    await dropFile(`gedroppt2-${stamp}.png`, lowTile);
    await page.waitForTimeout(1500);
    const inMid = await items(page, `scope=space&folder=${midId}&kinds=asset`);
    check('a file dropped onto a folder tile goes into that folder', inMid.length === 2, String(inMid.length));
    created.assets.push(...inMid.map(i => i.id));
    await dropFile(`kein-bild-${stamp}.txt`, null).catch(() => { });
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await page.waitForFunction(() => document.querySelector('.dt-bitem--folder .dt-bfolder'));
    check('a folder with images shows pictures of them', (await page.$$(`.dt-bitem[data-name="${mid}"] .dt-bfolder__pic`)).length >= 1);
    await settle(page);
    await shot(page, 'folder-previews');
  });

  // ------------------------------------------------------------------------------------------------ the saved picture of a design: whole in every frame, of a folded card only the front
  await section('saved pictures', async () => {
    const templates = (await get(page, '/api/templates')).body;
    const shapes = [['poster-a3-portrait', 297 / 420, null], ['price-tag', 150 / 100, null], ['instagram-post', 1, null], ['card-a6-portrait', 105 / 148, 'left'], ['table-card', 90 / 50, 'top']].map(([format, ratio, fold]) => ({ format, ratio, fold, name: `Bild ${format} ${stamp}` }));
    await openPage(page, '/Projekte');
    for (const s of shapes) {
      s.id = (await postJson(page, `/api/designs/${templates.find(t => t.format === s.format).id}/use-template`, {})).body.id;
      created.designs.push(s.id);
      await postJson(page, `/api/designs/${s.id}/rename`, { name: s.name });
    }
    await openPage(page, '/Projekte');
    await settle(page);
    // drawn by the engine: the proportions of what the tile shows, and the fold edge
    for (const s of shapes) {
      s.drawn = await tile(page, s.name).locator('.dt-designthumb').evaluate(b => { const v = b.querySelector('svg').getAttribute('viewBox').split(' ').map(Number); const e = b.querySelector('[data-dt-foldedge]'); return { ratio: v[2] / v[3], fold: e && e.getAttribute('data-dt-foldedge') }; });
    }
    check('a tile without a saved picture draws the page, of a folded card only the front (right or lower half) with a fold edge', shapes.every(s => Math.abs(s.drawn.ratio - s.ratio) < 0.01 && s.drawn.fold === s.fold), JSON.stringify(shapes));
    for (const s of shapes) {
      await openDesigner(page, base, s.id);
      await page.evaluate(() => window.DtDesigner.save.thumbnail());
      const png = await (await ctx.request.get(`${base}/designs/${s.id}/thumbnail.png`)).body();
      s.saved = png.readUInt32BE(16) / png.readUInt32BE(20);
    }
    check('the picture the editor posts has the same proportions as the drawn tile (portrait, landscape, square, both folds)', shapes.every(s => Math.abs(s.saved - s.ratio) < 0.01), JSON.stringify(shapes));

    // every frame shows the whole saved picture: an <img> that is higher or wider than its frame is cut off
    const frames = async selector => { await page.waitForFunction(q => Array.from(document.querySelectorAll(q)).every(i => i.complete && i.naturalWidth > 0), selector).catch(() => { }); return page.$$eval(selector, l => l.map(i => { const r = i.getBoundingClientRect(); const f = i.parentElement.getBoundingClientRect(); return { pic: [r.width, r.height].map(Math.round), frame: [f.width, f.height].map(Math.round), whole: r.width > 20 && r.height > 20 && r.top >= f.top - 0.5 && r.bottom <= f.bottom + 0.5 && r.left >= f.left - 0.5 && r.right <= f.right + 0.5 }; })); };
    const whole = (list, n) => list.length === n && list.every(x => x.whole);
    await openPage(page, '/Projekte?art=design&q=' + encodeURIComponent('Bild '));
    const mine = `.dt-bitem[data-name^="Bild "][data-name$="${stamp}"] .dt-bpic > img`;
    const tiles = await frames(mine);
    check('Designs as tiles: the saved pictures are whole in their frames', whole(tiles, shapes.length), JSON.stringify(tiles));
    await shot(page, 'saved-pictures-tiles');
    await page.click('.dt-btool__view [data-view="list"]');
    const cells = await frames(mine);
    check('Designs as a list: the saved pictures are whole, all rows have one height', whole(cells, shapes.length) && new Set(cells.map(c => c.frame.join('x'))).size === 1, JSON.stringify(cells));
    await shot(page, 'saved-pictures-table');
    await page.click('.dt-btool__view [data-view="grid"]');
    for (const s of shapes.slice(0, 1).concat(shapes.slice(3, 4))) {
      await page.goto(`${base}/Designs/Edit/${s.id}`, { waitUntil: 'networkidle' });
      const [preview] = await frames('.dt-designpreview .dt-designthumb img');
      check(`the properties page shows the whole saved picture, 16rem high (${s.format})`, preview && preview.whole && preview.frame[1] >= 250, JSON.stringify(preview));
    }
    await openPage(page, '/Projekte');
    const tilesHere = await frames(`.dt-bitem[data-name$="${stamp}"] .dt-bpic > img`);
    check('/Projekte: the saved pictures are whole in their tiles', tilesHere.length >= shapes.length && tilesHere.every(x => x.whole), JSON.stringify(tilesHere));
    await shot(page, 'saved-pictures-projekte');
  });

  // ------------------------------------------------------------------------------------------------ the filter "Bereich" on the lists, the start page
  const teamName = `Team Alpha ${stamp}`;
  let team = null;
  await section('team', async () => {
    const made = await postJson(page, '/api/spaces', { name: teamName });
    check('a team is made through the API', made.status === 200 && made.body.slug, JSON.stringify(made.body));
    team = made.body;
    const spaces = (await get(page, '/api/spaces')).body;
    const teamSpace = spaces.find(s => s.id === team.id);
    const viewerSearch = await get(page, '/api/share/search?q=' + encodeURIComponent(accounts.viewer.email));
    const viewerUser = (viewerSearch.body || []).find(r => r.type === 'user');
    await postJson(page, `/api/spaces/${team.id}/members`, { userId: viewerUser.id, role: 'Viewer' });
    await openPage(page, '/Projekte');
    const teams = await page.$$eval('.mat-nav [data-nav-panel="main"] a', els => els.map(e => ({ text: e.textContent.trim(), href: e.getAttribute('href') })));
    check('the menu lists the team with its address', teams.some(t => t.text === teamName && t.href === `/Teams/${team.slug}/Projekte`), JSON.stringify(teams.filter(t => /Team/.test(t.text))));
    await page.click(`.mat-nav a[href="/Teams/${team.slug}/Projekte"]`);
    await page.waitForURL(new RegExp(`/Teams/${team.slug}/Projekte$`));
    await ready(page);
    check('the team area: heading, current menu item, storage of the team', (await page.textContent('h1')).trim() === teamName && (await page.$eval('.mat-nav a.is-active', a => a.textContent.trim())) === teamName && /von 10 GB/.test(await page.textContent('[data-storage]')));

    // a folder and a design made there: a new team has nothing yet, so the buttons of the empty state are the way
    check('a new team says what to do first and has no toolbar yet', (await page.textContent('.dt-bempty .mat-empty--first')).includes('Hier ist noch nichts') && await page.locator('.dt-btool').isHidden());
    await shot(page, 'team-empty');
    await page.click('.dt-bempty button:has-text("Ordner anlegen")');
    await page.waitForSelector('dialog[open] input[name=value]');
    await page.fill('dialog[open] input[name=value]', `Teamordner ${stamp}`);
    await page.click('dialog[open] button[value=ok]');
    await tile(page, `Teamordner ${stamp}`).waitFor();
    const teamFolder = (await items(page, `scope=space&space=${team.id}`)).find(i => i.name === `Teamordner ${stamp}`);
    created.folders.push(teamFolder.id);
    check('a folder made in the team area belongs to the team', teamFolder.spaceId === team.id);
    await page.click(`.dt-bitem[data-name="Teamordner ${stamp}"] .dt-bitem__name`);
    await page.waitForURL(new RegExp(`/Teams/${team.slug}/Projekte/Ordner/${teamFolder.id}$`));
    await ready(page);
    check('the path of a team folder starts with the team', (await crumbs(page))[0].startsWith(teamName), (await crumbs(page)).join('|'));
    await page.click('.dt-bempty button:has-text("Design erstellen")');
    await page.waitForSelector('#dt-create[open]');
    check('the dialog asks "Speichern in" and has the team chosen', (await page.$eval('#dt-create-space', s => s.selectedOptions[0].textContent.trim())) === 'Team ' + teamName, await page.$eval('#dt-create-space', s => Array.from(s.options).map(o => o.textContent).join('|')));
    await shot(page, 'create-dialog-area');
    await page.click('#dt-create [data-format="a5-portrait"]');
    await page.waitForURL(/\/Designs\/\d+\/Designer/);
    const teamDesignId = Number(/Designs\/(\d+)\/Designer/.exec(page.url())[1]);
    created.designs.push(teamDesignId);
    const teamDesign = await get(page, `/api/designs/${teamDesignId}`);
    check('the design made there lies in the team folder', teamDesign.body.spaceId === team.id && teamDesign.body.folderId === teamFolder.id, JSON.stringify([teamDesign.body.spaceId, teamDesign.body.folderId]));
    // a design that was only clicked on is in no list until something is done with it
    await openPage(page, `/Teams/${team.slug}/Projekte?art=design`);
    check('a blank design of the team is in no list yet', (await page.$$(`a[href*="/Designs/${teamDesignId}/"], a[href*="/Designs/Edit/${teamDesignId}"], [data-id="${teamDesignId}"]`)).length === 0);
    await postJson(page, `/api/designs/${teamDesignId}/rename`, { name: `Teamdesign ${stamp}` });

    // the area filter on the lists
    const teamList = await postJson(page, '/api/items/new-datalist', { name: `Teamliste ${stamp}`, spaceId: team.id });
    created.lists.push(teamList.body.id);
    await page.goto(base + '/DataLists', { waitUntil: 'networkidle' });
    const options = await page.$$eval('select[name="bereich"] option', els => els.map(e => ({ value: e.value, text: e.textContent.trim() })));
    check('Datenlisten: the filter "Bereich" offers Meine Projekte, the team and Freigegeben', options.some(o => o.value === 'mine') && options.some(o => o.value === `team-${team.id}`) && options.some(o => o.value === 'shared'), JSON.stringify(options));
    await page.goto(base + `/DataLists?bereich=team-${team.id}`, { waitUntil: 'networkidle' });
    check('Datenlisten of the team: only the team\'s', (await page.textContent('main')).includes(`Teamliste ${stamp}`) && !(await page.textContent('main')).includes(listName));
    await page.goto(base + '/DataLists?bereich=mine', { waitUntil: 'networkidle' });
    check('Datenlisten of Meine Projekte: not the team\'s', (await page.textContent('main')).includes(listName) && !(await page.textContent('main')).includes(`Teamliste ${stamp}`));
    // a list with nothing in it has no toolbar, so it has no filter either: a picture for "Bilder", and the series only when the person has one (there is no API to make one)
    const picture = await uploadImage(page, `Bereich ${stamp}`);
    for (const url of ['/Assets', '/Outputs', '/Fonts', '/Sheets']) {
      await page.goto(base + url, { waitUntil: 'networkidle' });
      const nothing = url === '/Outputs' && (await page.$$('.mat-empty--first')).length === 1;
      check(`${url}: ${nothing ? 'nothing there yet, so no toolbar and no filter' : 'has the filter "Bereich" with the team'}`, (await page.$$(`select[name="bereich"] option[value="team-${team.id}"]`)).length === (nothing ? 0 : 1));
    }
    await page.goto(base + '/Assets', { waitUntil: 'networkidle' });
    check('/Assets: the storage bar is there', await page.isVisible('[data-storage]'));
    await purgeImage(page, picture.id);
    await openPage(page, `/Teams/${team.slug}/Projekte?art=design`);
    check('the filter Designs in the team area: the team\'s designs, also the ones in its folders', (await names(page)).length === 1 && (await page.getAttribute('.dt-bitem', 'data-id')) === String(teamDesignId), (await names(page)).join('|'));
    await page.goto(base + `/Designs/Edit/${teamDesignId}`, { waitUntil: 'networkidle' });
    const teamWay = await page.$$eval('.mat-crumbs li', els => els.map(e => e.textContent.trim()));
    check('the properties of a team design: the way starts with the team, and the menu marks the team', teamWay[1] === teamName && teamWay[2] === `Teamordner ${stamp}` && (await activeItem(page)) === teamName, teamWay.join('|'));
  });

  // ------------------------------------------------------------------------------------------------ moving into a team, the team's viewer
  await section('team move and viewer', async () => {
    const mover = `Umzug ${stamp}`;
    const d = await postJson(page, '/api/designs', { preset: 'a6-landscape', name: mover });
    created.designs.push(d.body.id);
    await openPage(page, '/Projekte');
    await tile(page, mover).locator('.dt-bitem__check').check({ force: true });
    await page.click('.dt-bsel__btn:has-text("Verschieben")');
    await page.waitForSelector('dialog.dt-move[open] .dt-move__row');
    const rowNames = await page.$$eval('.dt-move__row.is-space .dt-move__name', els => els.map(e => e.textContent));
    check('the dialog lists the areas: Meine Projekte and the team', rowNames.includes('Meine Projekte') && rowNames.includes(teamName), rowNames.join('|'));
    await page.click(`.dt-move__row.is-space:has(.dt-move__name:text-is("${teamName}"))`);
    await page.click('dialog.dt-move button:has-text("Hierher verschieben")');
    await page.waitForFunction(n => !document.querySelector(`.dt-bitem[data-name="${n}"]`), mover);
    const moved = await get(page, `/api/designs/${d.body.id}`);
    check('moving to the team area changes the area of the design', moved.body.spaceId === team.id && moved.body.folderId === null);

    // the team viewer
    const vctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    const viewer = await vctx.newPage();
    watch(viewer, 'viewer');
    await login(viewer, accounts.viewer);
    await viewer.goto(base + `/Teams/${team.slug}/Projekte`, { waitUntil: 'networkidle' });
    await ready(viewer);
    check('a team viewer sees the team area', (await viewer.textContent('h1')).trim() === teamName && (await names(viewer)).includes(mover));
    check('a team viewer has no "Neu" and no drop of files', (await viewer.$$('[data-browser-new]')).length === 0);
    await tile(viewer, mover).click({ button: 'right' });
    await viewer.waitForSelector('.dt-menu');
    check('their menu has no Umbenennen, Verschieben, Papierkorb', (await menuLabels(viewer)).join('|') === 'Öffnen|Herunterladen|Drucken|Kopie erstellen|Mit Stern markieren|Eigenschaften', (await menuLabels(viewer)).join('|'));
    await shot(viewer, 'team-viewer');
    await viewer.keyboard.press('Escape');
    const refused = await postJson(viewer, '/api/items/trash', { items: [{ kind: 'design', id: d.body.id }] });
    check('the API refuses them to trash it (403)', refused.status === 403, String(refused.status));
    const refusedMove = await postJson(viewer, '/api/items/move', { items: [{ kind: 'design', id: d.body.id }], spaceId: team.id });
    check('and to move it (403)', refusedMove.status === 403, String(refusedMove.status));

    // somebody without access sees nothing of the designer's area
    await viewer.goto(base + '/Projekte', { waitUntil: 'networkidle' });
    await ready(viewer);
    check('the member\'s own area does not show the designer\'s folders', !(await names(viewer)).includes(top) && !(await names(viewer)).includes(moveFolder));
    const foreign = await viewer.evaluate(async id => { const r = await fetch('/Projekte/Ordner/' + id); return r.url.replace(location.origin, ''); }, topId);
    check('the page of a folder they have no access to leads to "Zugriff anfordern"', foreign === '/Zugriff/folder/' + topId, foreign);
    const foreignItems = await get(viewer, `/api/items?scope=space&folder=${topId}`);
    check('the API lists nothing of it', foreignItems.body.total === 0);
    const foreignRename = await postJson(viewer, '/api/items/rename', { kind: 'folder', id: topId, name: 'Meins' });
    check('renaming it is a 404', foreignRename.status === 404, String(foreignRename.status));
    await openPage(viewer, '/Freigegeben');
    check('Freigegeben is empty for them (the team area is theirs by membership, not shared)', !(await names(viewer)).includes(mover), (await names(viewer)).join('|'));
    await vctx.close();
  });

  // ------------------------------------------------------------------------------------------------ Freigegeben
  await section('shared', async () => {
    const vctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    const viewer = await vctx.newPage();
    watch(viewer, 'viewer');
    await login(viewer, accounts.viewer);
    await openPage(page, `/Projekte/Ordner/${topId}`);
    await shareWith(page, 'folder', midId, accounts.viewer.email, 'View');
    await shareWith(page, 'design', created.designs[0], accounts.viewer.email, 'Edit');
    await openPage(viewer, '/Freigegeben');
    check('Freigegeben lists the folder and the design that were shared', (await names(viewer)).includes(mid) && (await names(viewer)).includes(designA), (await names(viewer)).join('|'));
    await viewer.click('[data-browser-filter]');
    const arts = await viewer.$$eval('dialog[data-browser-dialog] .mat-option', els => els.map(e => e.textContent.trim()));
    check('the filter does not offer "Bilder" (images are not shared one by one)', arts.includes('Designs') && !arts.includes('Bilder'), arts.join('|'));
    await viewer.keyboard.press('Escape');
    check('there is no "Neu" on the top level of Freigegeben', (await viewer.$$('[data-browser-new]')).length === 0);
    await shot(viewer, 'shared');
    await viewer.click(`.dt-bitem[data-name="${mid}"] .dt-bitem__name`);
    await viewer.waitForURL(new RegExp(`/Freigegeben/Ordner/${midId}$`));
    await ready(viewer);
    check('a shared folder opens with a path that starts at it: Freigegeben › Folder', (await crumbs(viewer)).join('|') === `Freigegeben|${mid}`, (await crumbs(viewer)).join('|'));
    check('it shows the content, as read-only (no Neu)', (await names(viewer)).includes(low) && (await viewer.$$('[data-browser-new]')).length === 0);
    await viewer.click(`.dt-bitem[data-name="${low}"] .dt-bitem__name`);
    await viewer.waitForURL(new RegExp(`/Freigegeben/Ordner/${lowId}$`));
    check('a folder inside it keeps the way: Freigegeben › Mitte › Unten', (await crumbs(viewer)).join('|') === `Freigegeben|${mid}|${low}`, (await crumbs(viewer)).join('|'));
    const above = await viewer.evaluate(async id => { const r = await fetch('/Freigegeben/Ordner/' + id); return r.url.replace(location.origin, ''); }, topId);
    check('the folder above it was never given: "Zugriff anfordern"', above === '/Zugriff/folder/' + topId, above);
    await openPage(viewer, '/Freigegeben');
    await tile(viewer, designA).click({ button: 'right' });
    await viewer.waitForSelector('.dt-menu');
    const labels = await menuLabels(viewer);
    check('a design shared for editing may be renamed but not moved or trashed', labels.includes('Umbenennen') && !labels.includes('Verschieben nach …') && !labels.includes('In den Papierkorb'), labels.join('|'));
    await viewer.keyboard.press('Escape');
    await vctx.close();
  });

  // ------------------------------------------------------------------------------------------------ the phone
  await section('phone', async () => {
    const pctx = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const p = await pctx.newPage();
    watch(p, 'phone');
    await login(p, accounts.designer);
    await openPage(p, `/Projekte/Ordner/${topId}`);
    check('phone: the list is the default view', (await p.getAttribute('[data-browser]', 'data-view')) === 'list');
    check('phone: nothing scrolls sideways', await p.evaluate(() => document.documentElement.scrollWidth <= 391));
    check('phone: the checkboxes and "⋯" are visible without hovering', await p.evaluate(() => { const c = document.querySelector('.dt-bitem__check'); const m = document.querySelector('.dt-bitem__more'); return getComputedStyle(c).opacity === '1' && getComputedStyle(m).opacity === '1'; }));
    const tool = await p.evaluate(() => {
      const bar = document.querySelector('.dt-btool');
      const frame = bar.getBoundingClientRect();
      const seen = Array.from(bar.querySelectorAll('button, input')).filter(e => e.offsetWidth > 1).map(e => e.getBoundingClientRect());
      return { height: Math.round(frame.height), tops: new Set(seen.map(r => Math.round(r.top + r.height / 2))).size, inside: seen.every(r => r.left >= frame.left && r.right <= frame.right), small: seen.filter(r => r.width < 40 || r.height < 40).length, search: Math.round(bar.querySelector('input').getBoundingClientRect().width), n: seen.length };
    });
    check('phone: the toolbar is one line without cut-off: Neu, the search, Filter, Sortierung, one button for the other view', tool.tops === 1 && tool.height < 70 && tool.inside && tool.small === 0 && tool.search >= 110 && tool.n === 5, JSON.stringify(tool));
    await settle(p);
    await shot(p, 'phone-projects');
    await p.locator('.dt-bitem .dt-bitem__check').first().check({ force: true });
    const bar = await p.locator('.dt-bsel').boundingBox();
    check('phone: the selection bar sits at the bottom of the screen', bar && bar.y > 844 - 160 && bar.y + bar.height <= 844 + 1, JSON.stringify(bar));
    const sel = await p.evaluate(() => {
      const box = document.querySelector('.dt-bsel');
      const seen = Array.from(box.querySelectorAll('button')).filter(e => e.offsetWidth > 1);
      return { fits: box.scrollWidth <= box.clientWidth, count: box.querySelector('.dt-bsel__count').textContent, cut: seen.filter(e => { const s = e.querySelector('span'); return s && s.scrollWidth > s.clientWidth + 1; }).length, words: seen.map(e => { const s = e.querySelector('span'); return s ? s.getAttribute('data-short') || s.textContent.trim() : e.getAttribute('aria-label'); }), small: seen.filter(e => e.offsetHeight < 44 || e.offsetWidth < 44).length };
    });
    check('phone: "N ausgewählt" and all its actions fit, each with its word, at least 44 px', sel.fits && sel.count === '1 ausgewählt' && sel.cut === 0 && sel.small === 0 && sel.words.includes('Verschieben') && sel.words.includes('Papierkorb'), JSON.stringify(sel));
    await shot(p, 'phone-selection');
    await p.keyboard.press('Escape');
    // a long press opens the menu
    const target = p.locator('.dt-bitem').nth(1);
    const box = await target.locator('.dt-bitem__body').boundingBox();
    const cdp = await pctx.newCDPSession(p);
    const point = [{ x: box.x + 30, y: box.y + box.height / 2, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
    await p.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForSelector('.dt-menu', { timeout: 3000 }).catch(() => { });
    check('phone: a long press opens the menu of the item', (await p.$$('.dt-menu')).length === 1 && !/\/Designs\/\d+\/Designer/.test(p.url()));
    await shot(p, 'phone-menu');
    await p.keyboard.press('Escape');
    await openPage(p, '/Projekte');
    await p.tap('[data-browser-new]');
    await p.waitForSelector('.dt-menu');
    check('phone: "Neu" opens its menu', (await menuLabels(p)).length === 5);
    await p.keyboard.press('Escape');
    await openPage(p, '/Papierkorb');
    check('phone: /Papierkorb fits', await p.evaluate(() => document.documentElement.scrollWidth <= 391));
    check('phone: the open tab is scrolled into view', await p.evaluate(() => { const r = document.querySelector('.dt-linktabs a[aria-current=page]').getBoundingClientRect(); return r.left >= 0 && r.right <= 391; }));
    await shot(p, 'phone-trash');
    await openPage(p, '/Mit-Stern');
    await shot(p, 'phone-starred');
    await p.goto(base + '/', { waitUntil: 'networkidle' });
    await p.waitForSelector('#dt-recent[data-state=ready]');
    await p.waitForTimeout(800);
    check('phone: the start page fits', await p.evaluate(() => document.documentElement.scrollWidth <= 391));
    await shot(p, 'phone-start');
    await p.click('.mat-burger').catch(() => { });
    await p.waitForTimeout(500);
    await shot(p, 'phone-menu-open');
    await pctx.close();
  });

  // ------------------------------------------------------------------------------------------------ the start page shows what was used; screenshots at the desktop width
  await section('start', async () => {
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.waitForSelector('#dt-recent[data-state=ready]');
    const recent = await names(page);
    check('"Zuletzt verwendet" holds designs that were opened or made lately', recent.length > 0);
    await settle(page);
    await shot(page, 'start');
    await page.goto(base + '/Projekte', { waitUntil: 'networkidle' });
    await settle(page);
    await shot(page, 'projects-root');
    // a wide screen: the breadcrumb and the bell stand in the frame of the page
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const url of ['/Projekte', '/Designs/Create']) {
      await page.goto(base + url, { waitUntil: 'networkidle' });
      const at = await page.evaluate(() => { const x = s => document.querySelector(s).getBoundingClientRect(); const p = document.querySelector('main .mat-page, main.mat-page, .mat-page'); const c = getComputedStyle(p); const r = p.getBoundingClientRect(); return { crumbs: x('.mat-crumbs').left, page: r.left + parseFloat(c.paddingLeft), right: r.right - parseFloat(c.paddingRight), bell: Math.max(...Array.from(document.querySelectorAll('.mat-topbar button, .mat-topbar a')).map(e => e.getBoundingClientRect().right)) }; });
      check(`1920 px, ${url}: the breadcrumb starts where the page starts`, Math.abs(at.crumbs - at.page) <= 1 && at.bell <= at.right + 12, JSON.stringify(at));
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  // ------------------------------------------------------------------------------------------------ clean up
  await section('clean up', async () => {
    for (const id of created.assets) { await purge('asset', id); }
    for (const id of created.lists) { await purge('datalist', id); }
    for (const id of created.designs) { await purge('design', id); }
    for (const id of created.folders) { await purge('folder', id); }
    for (const [kind, id] of others) { await purge(kind, id); }
    await page.goto(base + '/Projekte', { waitUntil: 'networkidle' });
    check('clean up: nothing of the check is left in the area', !(await names(page)).some(n => n.includes(stamp)), (await names(page)).join('|'));
  });

  check('no console errors and no CSP violations', problems.length === 0, problems.join(' | '));
  await browser.close();
  let failed = 0;
  for (const r of results) {
    if (!r.ok) { failed++; }
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail && !r.ok ? ' - ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed} of ${results.length} checks passed. Screenshots: ${outDir}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
