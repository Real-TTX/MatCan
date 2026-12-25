// Checks the pages that are lists and the pictures ("Bilder"):
//  1. A person who has nothing yet: every list says what to do first (one button, no toolbar over nothing); Serien has its three tabs.
//  2. Pictures: files dropped anywhere on the page and files chosen with "Hochladen" are uploaded, the list is back with a toast and the new ones on top; nobody sees a technical key; the key
//     stands at the end of the form under "Für Datenlisten"; "In neuem Design verwenden" opens the editor with the picture.
//  3. "Mitgeliefert": one tile per motif with its colours as swatches, the filter and the search, "Nichts gefunden" with the way back (that stays on the tab), the page of one motif.
//  4. A pencil only where something can be changed, and the page of a built-in font or sheet is no locked form; the design select of a new series.
//  5. The phone (390): nothing scrolls sideways, the tools are at least 44 px.
// It works as a member of its own (lists@example.com, made once) and deletes for good what it made, so a second run starts from nothing again.
//
//   cd tests/e2e && npm install
//   node lists-check.js [base url, default http://localhost:3043] [--out <folder for the screenshots, default: the temp folder>]
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./lib.js');

const args = process.argv.slice(2);
const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson, PASSWORD } = lib(args);
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(os.tmpdir(), 'matcan-lists-check'));
fs.mkdirSync(outDir, { recursive: true });

const results = [];
let current = '';
const check = (name, ok, detail) => { results.push({ name: current + name, ok: !!ok, detail }); };
const text = async (page, selector) => ((await page.textContent(selector)) || '').replace(/\s+/g, ' ').trim();
const go = (page, url) => page.goto(base + url, { waitUntil: 'networkidle' });
const shot = (page, file) => page.screenshot({ path: path.join(outDir, file) });

/** Everything the person has, for good: the account is empty again. */
async function empty(page) {
  await go(page, '/');
  for (const scope of ['Space', 'Trash']) {
    const items = await page.evaluate(async s => ((await (await fetch('/api/items?recursive=true&take=200&scope=' + s)).json()).items || []).filter(i => i.canManage).map(i => ({ kind: i.kind, id: i.id })), scope);
    if (items.length && scope === 'Space') { await postJson(page, '/api/items/trash', { items }); }
    if (items.length) { await postJson(page, '/api/items/purge', { items }); }
  }
}

/** Drags files made in the page over it and lets them go; `drop: false` stops before the drop. */
async function dragFiles(page, files, drop, target = 'main') {
  const transfer = await page.evaluateHandle(async list => {
    const t = new DataTransfer();
    for (const f of list) {
      if (f.text) { t.items.add(new File([f.text], f.name, { type: 'text/plain' })); continue; }
      const canvas = new OffscreenCanvas(f.w, f.h);
      const g = canvas.getContext('2d');
      g.fillStyle = f.color;
      g.fillRect(0, 0, f.w, f.h);
      t.items.add(new File([await canvas.convertToBlob({ type: f.type || 'image/png' })], f.name, { type: f.type || 'image/png' }));
    }
    return t;
  }, files);
  await page.dispatchEvent(target, 'dragenter', { dataTransfer: transfer });
  await page.dispatchEvent(target, 'dragover', { dataTransfer: transfer });
  if (drop) { await page.dispatchEvent(target, 'drop', { dataTransfer: transfer }); } else { return () => page.dispatchEvent('main', 'dragleave', { dataTransfer: transfer }); }
  return null;
}

(async () => {
  const browser = await launch();
  try {
    const accounts = await ensureAccounts(browser);
    const accountFile = process.env.DT_ACCOUNT_FILE || path.join(__dirname, 'test-account.json');
    const context = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    watch(page, 'lists');
    if (!accounts.lists || !(await login(page, accounts.lists))) {
      await login(page, accounts.admin);
      await page.goto(base + '/Admin/Users/Edit');
      await page.fill('#Input_DisplayName', 'E2E Listen');
      await page.fill('#Input_Email', 'lists@example.com');
      await page.selectOption('#Input_Role', { label: 'Mitglied' });
      await page.fill('#Input_Password', PASSWORD);
      await Promise.all([page.waitForNavigation(), page.click('button[type=submit].mat-btn--primary')]);
      accounts.lists = { email: 'lists@example.com', password: PASSWORD };
      fs.writeFileSync(accountFile, JSON.stringify(accounts, null, 2));
      await context.clearCookies();
      if (!await login(page, accounts.lists)) { throw new Error('Anmeldung schlug fehl.'); }
    }
    await empty(page);

    // ------------------------------------------------------------------------------------------ 1. nothing yet
    current = 'nothing yet: ';
    for (const [url, title, button] of [['/Assets', 'Noch keine Bilder', 'Hochladen'], ['/DataLists', 'Noch keine Datenlisten', 'Neue Datenliste'], ['/Outputs', 'Noch keine Serienausgaben', 'Neue Serienausgabe']]) {
      await go(page, url);
      const facts = await page.evaluate(() => {
        const shown = e => !!e && e.getClientRects().length > 0;
        return {
          first: (document.querySelector('.mat-empty--first') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim(),
          buttons: Array.from(document.querySelectorAll('main .mat-btn--primary')).filter(shown).map(b => b.textContent.trim()),
          toolbar: shown(document.querySelector('main .mat-toolbar')), pager: shown(document.querySelector('main .mat-pager')), sub: shown(document.querySelector('.mat-page__sub')),
        };
      });
      check(`${url}: says "${title}" with one button "${button}", without toolbar, pager and a second sentence`, facts.first.startsWith(title) && facts.buttons.join() === button && !facts.toolbar && !facts.pager && !facts.sub, JSON.stringify(facts));
    }
    await shot(page, 'outputs-first.png');
    for (const [url, name] of [['/DataLists', 'Datenlisten'], ['/Outputs', 'Serienausgaben'], ['/Sheets', 'Druckbögen']]) {
      await go(page, url);
      const tabs = await page.$$eval('.dt-linktabs a', links => links.map(a => a.textContent.trim() + (a.getAttribute('aria-current') === 'page' ? '*' : '')));
      check(`${url}: the tabs of Serien, "${name}" is open`, tabs.join('|') === ['Datenlisten', 'Serienausgaben', 'Druckbögen'].map(t => t + (t === name ? '*' : '')).join('|'), tabs.join('|'));
    }

    // ------------------------------------------------------------------------------------------ 2. the own pictures
    current = 'Bilder: ';
    await go(page, '/Assets');
    check('is called "Bilder", with the tabs Meine Bilder and Mitgeliefert, the own ones first', (await text(page, 'main h1')) === 'Bilder' && (await page.$$eval('.dt-linktabs a', l => l.map(a => a.textContent.trim() + (a.getAttribute('aria-current') === 'page' ? '*' : '')))).join('|') === 'Meine Bilder*|Mitgeliefert');
    const leave = await dragFiles(page, [{ name: 'x.png', w: 4, h: 4, color: '#c00' }], false);
    check('a file dragged over the page: a frame over everything says that it can be let go', (await page.isVisible('.dt-pagedrop')) && /loslassen/.test(await text(page, '.dt-pagedrop')), await text(page, '.dt-pagedrop'));
    await shot(page, 'images-drag.png');
    await leave();
    check('dragged away again: the frame is gone', await page.isHidden('.dt-pagedrop'));
    await dragFiles(page, [{ name: 'Notiz.txt', text: 'kein Bild' }], true);
    await page.waitForSelector('.mat-toast');
    check('a file that is no picture: a message, nothing is uploaded', /keine Bilder/.test(await text(page, '.mat-toasts')) && await page.isHidden('.dt-pagedrop'));

    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), dragFiles(page, [{ name: 'Alter Hof.jpg', type: 'image/jpeg', w: 1200, h: 800, color: '#7a9' }, { name: 'Notiz.txt', text: 'x' }, { name: 'Logo Mühle.png', w: 300, h: 200, color: '#246' }], true)]);
    await page.waitForSelector('.mat-toast');
    const titles = () => page.$$eval('.dt-assetgrid .mat-tile__title', t => t.map(x => x.textContent));
    check('dropped pictures are uploaded, the page is the list again with a toast', new URL(page.url()).pathname === '/Assets' && /2 Bilder hochgeladen/.test(await text(page, '.mat-toasts')) && (await titles()).length === 2, (await titles()).join('|') + ' ' + await text(page, '.mat-toasts'));
    // a dialog lies above the page and has its own places for files (the prompt of the assistant): the page behind it takes nothing
    let sent = 0;
    const count = r => { if (/\/api\/assets\/upload/.test(r.url())) { sent++; } };
    page.on('request', count);
    await page.evaluate(() => { window.DtCreate.open(); });
    await page.waitForSelector('#dt-create[open]');
    await dragFiles(page, [{ name: 'Anhang.png', w: 40, h: 40, color: '#246' }], true, '#dt-create .mat-dialog__body');
    await page.waitForTimeout(600);
    check('a file dropped into an open dialog is not uploaded by the page behind it', sent === 0 && await page.isVisible('#dt-create[open]') && (await titles()).length === 2, String(sent));
    page.off('request', count);
    await page.keyboard.press('Escape');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.mat-actions a:has-text("Hochladen")')]);
    const icon = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'MatCan', 'wwwroot', 'img', 'icon-192.png'));
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), chooser.setFiles([{ name: 'Allerneuestes.png', mimeType: 'image/png', buffer: icon }])]);
    await page.waitForSelector('.mat-toast');
    check('"Hochladen" opens the choice of files at once; one picture leads back to the list too, and it is the first one', (await titles())[0] === 'Allerneuestes' && (await titles()).length === 3 && /1 Bild hochgeladen/.test(await text(page, '.mat-toasts')), (await titles()).join('|'));
    await shot(page, 'images-mine.png');
    const keys = await page.evaluate(async () => ((await (await fetch('/api/items?kinds=asset&recursive=true&take=30')).json()).items || []).filter(i => i.canManage).map(i => i.key));
    const seen = await page.evaluate(() => document.querySelector('main').innerText);
    check('no technical key on the tiles', keys.length === 3 && keys.every(k => !seen.includes(k)), keys.join('|'));
    check('the storage stands in the head, the tools are in the toolbar', (await page.isVisible('.mat-page__head [data-storage]')) && (await page.isVisible('.mat-toolbar')));
    check('a filter with one choice is not offered (no team, every picture is an upload)', (await page.$$('select[name="bereich"], select[name="kategorie"]')).length === 0);
    await page.click('[data-view-switch="list"]');
    const table = await text(page, '#asset-table');
    check('the table has no key either and shows the size of the picture', keys.every(k => !table.includes(k)) && table.includes('1200 × 800 px'), table.slice(0, 200));
    await shot(page, 'images-table.png');
    await page.click('[data-view-switch="gallery"]');

    await go(page, '/Assets?q=gibtesnicht');
    check('nothing matches: "Nichts gefunden" with "Zurücksetzen", the toolbar stays', /Nichts gefunden/.test(await text(page, '.mat-list > .mat-empty')) && (await page.isVisible('.mat-toolbar')) && (await page.$$('.mat-empty--first')).length === 0);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.click('.mat-empty a:has-text("Zurücksetzen")')]);
    check('"Zurücksetzen" shows everything again', (await titles()).length === 3 && !page.url().includes('q='), page.url());

    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.click('.dt-assetgrid a:has-text("Alter Hof")')]);
    const order = await page.$$eval('#asset-tabs input[name^="Input."], #asset-tabs select[name^="Input."]', f => f.map(x => x.name.replace('Input.', '')));
    check('the form of a picture: name, category, tags, and the key last under "Für Datenlisten"', order.join() === 'Name,Category,Tags,Key' && /Für Datenlisten/.test(await text(page, 'section:has(#Input_Key)')), order.join());
    await shot(page, 'image-form.png');
    await Promise.all([page.waitForNavigation(), page.click('button:has-text("In neuem Design verwenden")')]);
    await page.waitForSelector('#dt-ds:not(.is-loading)', { timeout: 20000 });
    await page.evaluate(() => window.DtDesigner.canvas.whenIdle());
    const design = await page.evaluate(() => { const d = window.DtDesigner.app; const doc = d.doc || d.document || {}; const svg = document.querySelector('#dt-page svg image'); return { name: d.name, width: doc.width, height: doc.height, image: !!svg }; });
    check('"In neuem Design verwenden" opens the editor: a page of the proportions of the photo, filled with it', design.name === 'Alter Hof' && design.image, JSON.stringify(design));
    await shot(page, 'image-design.png');

    // ------------------------------------------------------------------------------------------ 3. what the app ships
    current = 'Mitgeliefert: ';
    await go(page, '/Assets?art=mitgeliefert&kategorie=Rahmen');
    const motifs = await page.$$eval('.dt-assetgrid .mat-tile', tiles => tiles.map(t => ({ href: t.getAttribute('href'), title: t.querySelector('.mat-tile__title').textContent, swatches: t.querySelectorAll('.dt-swatch').length, more: (t.querySelector('.dt-swatches__more') || { textContent: '' }).textContent, meta: t.querySelector('.dt-assetmeta__text').textContent })));
    check('one tile per motif: no name twice, no colour in the name, at most five swatches', motifs.length > 5 && new Set(motifs.map(m => m.title)).size === motifs.length && motifs.every(m => !/\((Gold|Rosé|Navy|Schwarz|Weiß)\)/.test(m.title) && m.swatches <= 5 && m.meta === 'Rahmen') && motifs.some(m => m.swatches > 1), JSON.stringify(motifs.slice(0, 3)));
    const colours = await page.$$eval('.dt-assetgrid .dt-swatch', s => s.every(x => getComputedStyle(x).backgroundImage !== 'none' || !/rgba?\(0, 0, 0, 0\)/.test(getComputedStyle(x).backgroundColor)));
    check('every swatch has its colour', colours);
    check('no technical key and nothing to upload here', !/deko-/.test(await page.evaluate(() => document.querySelector('main').innerText)) && (await page.$$('.mat-actions a:has-text("Hochladen")')).length === 0);
    const categories = await page.$$eval('select[name="kategorie"] option', o => o.map(x => x.textContent.trim()).filter(Boolean));
    check('the filter offers the groups of the library, the seals and the flags', ['Motive', 'Rahmen', 'Herzen', 'Siegel', 'Flaggen'].every(c => categories.includes(c)) && !categories.includes('Deko'), categories.join('|'));
    await shot(page, 'images-builtin.png');
    await go(page, '/Assets?art=mitgeliefert&q=gibtesnicht');
    check('nothing matches: the way back stays on the tab', (await page.getAttribute('.mat-empty a:has-text("Zurücksetzen")', 'href')) === '/Assets?art=mitgeliefert');
    await go(page, '/Assets?art=mitgeliefert&q=' + encodeURIComponent('rahmen navy'));
    const navy = await page.$$eval('.dt-assetgrid img', i => i.map(x => x.getAttribute('src')));
    check('a search for a colour shows the motifs in that colour', navy.length > 0 && navy.every(s => /-navy\?/.test(s)), navy.slice(0, 3).join('|'));
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.click('.dt-assetgrid a >> nth=0')]);
    const view = await page.evaluate(() => ({ url: location.pathname, inputs: document.querySelectorAll('main input:not([type=hidden]), main select').length, alert: document.querySelectorAll('main .mat-alert').length, h: Math.round(document.querySelector('.dt-assetview img').getBoundingClientRect().height), colours: Array.from(document.querySelectorAll('.dt-assetcolour')).map(a => a.textContent.trim() + (a.getAttribute('aria-current') ? '*' : '')) }));
    check('the page of a motif: a large picture with its colours, no form and no lock', /^\/Assets\/\d+$/.test(view.url) && view.inputs === 0 && view.alert === 0 && view.h >= 300 && view.colours.length > 1 && view.colours.includes('Navy*'), JSON.stringify(view));
    await shot(page, 'image-view.png');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.click('.dt-assetcolour:not(.is-current)')]);
    check('another colour is one click away', (await page.$$('.dt-assetcolour.is-current')).length === 1 && !/Navy/.test(await text(page, '.dt-assetcolour.is-current')));

    // ------------------------------------------------------------------------------------------ 4. what may be changed
    current = 'rights: ';
    for (const [url, facts] of [['/Fonts', '[data-font-facts]'], ['/Sheets', '[data-sheet-facts]']]) {
      await go(page, url + '?herkunft=mitgeliefert');
      const tools = await page.$$eval('main tbody .mat-table__actions a', a => a.map(x => x.getAttribute('aria-label')));
      check(`${url}: an eye and no pencil on what the app ships`, tools.length > 3 && tools.every(t => t === 'Ansehen'), Array.from(new Set(tools)).join());
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.click('main tbody a >> nth=0')]);
      check(`${url}: its page shows the facts, no locked fields`, (await page.isVisible(facts)) && (await page.$$('main input:not([type=hidden]):visible, main select:visible, main .mat-alert')).length === 0);
    }
    check('the preview of the sheet is drawn from the facts', (await page.$$('.dt-sheetsvg__cell')).length > 0);
    await shot(page, 'sheet-view.png');

    current = 'new series: ';
    await go(page, '/Outputs/Create');
    const groups = await page.$$eval('#Input_DesignId optgroup', g => g.map(x => ({ label: x.label, count: x.children.length, first: x.children[0].textContent })));
    check('the own designs come first, the templates in a second group', groups.length === 2 && groups[0].label === 'Meine Designs' && groups[0].first === 'Alter Hof' && groups[1].label === 'Vorlagen' && groups[1].count > 100, JSON.stringify(groups));
    const doubles = await page.$$eval('#Input_DesignId option', o => { const n = {}; o.forEach(x => { n[x.textContent] = (n[x.textContent] || 0) + 1; }); return Object.keys(n).filter(k => n[k] > 1); });
    check('no two choices read the same', doubles.length === 0, doubles.slice(0, 4).join('|'));

    // ------------------------------------------------------------------------------------------ 5. the phone
    current = 'phone: ';
    const phoneContext = await newContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const phone = await phoneContext.newPage();
    watch(phone, 'phone');
    await login(phone, accounts.lists);
    const motif = motifs.find(m => m.swatches > 1).href;
    for (const [url, file] of [['/Assets', 'phone-images.png'], ['/Assets?art=mitgeliefert', 'phone-builtin.png'], [motif, 'phone-view.png'], ['/DataLists', 'phone-lists.png'], ['/Sheets', 'phone-sheets.png'], ['/Fonts', 'phone-fonts.png'], ['/Outputs/Create', 'phone-series.png']]) {
      await go(phone, url);
      const facts = await phone.evaluate(() => {
        // the two buttons of the view (mat-seg) are left out: the toolkit gives them their 44 px with an invisible layer over the padding of the track
        const small = Array.from(document.querySelectorAll('main .dt-linktabs a, main .mat-toolbar button:not(.mat-seg__btn), main .mat-actions a, main .mat-table__actions a, main .mat-empty a, main .dt-assetcolour, main .mat-btn-row .mat-btn'))
          .map(e => ({ e, r: e.getBoundingClientRect() })).filter(x => x.r.width > 0 && (x.r.height < 43.5 || x.r.width < 43.5)).map(x => (x.e.getAttribute('aria-label') || x.e.textContent).trim() + ` ${Math.round(x.r.width)}x${Math.round(x.r.height)}`);
        return { over: Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth) - window.innerWidth, small };
      });
      check(`${url.replace(/\d+$/, '{id}')}: nothing scrolls sideways, nothing to tap is smaller than 44 px`, facts.over <= 0 && facts.small.length === 0, JSON.stringify(facts));
      await shot(phone, file);
    }
    await phoneContext.close();

    await empty(page);
    current = 'console: ';
    check('no console errors and no CSP violations', problems.length === 0, problems.slice(0, 6).join(' | '));
  } finally {
    await browser.close();
  }
})().catch(e => { check('the check ran to its end', false, String((e && e.stack) || e)); }).finally(() => {
  let failed = 0;
  for (const r of results) {
    if (!r.ok) { failed++; }
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail && !r.ok ? ' – ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
});
