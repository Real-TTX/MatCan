// Checks the mechanics of the editor in a real browser (Playwright's headless shell): drawing with the pointer and the keyboard, snapping, undo, layers, the Daten panel (fields,
// preview with a data list), autosave, drafts and offline, the edit conflict, the viewer, the demo label of docs/PLAN.md section 1.2, a tablet with touch and a phone. The Canva-style
// features (rail, context menu, paste and drop, media browser, pages, groups, download) are in canva-check.js. Screenshots at 1440x900, 1024x768 and 390x844 go to the temp folder
// (designer-*.png; the screenshots of the README come from screens.js). Zero console errors and zero CSP violations are part of the result.
//
//   cd tests/e2e && npm install
//   node designer-check.js [base url, default http://localhost:3043] [--out <folder for the screenshots, default: the temp folder>]
//
// Accounts: tests/e2e/test-account.json ({ "designer": {email,password}, "viewer": {...}, "admin": {...} }) is used when it exists. On an empty database the setup assistant creates the
// administrator (admin@example.com), who creates a designer and a viewer through the admin pages; the file is written.
const fs = require('fs');
const path = require('path');
const lib = require('./lib.js');
const E = require('./editor-lib.js');
const { demoDocument, demoRows } = require('./demo-label.js');

const args = process.argv.slice(2);
const { base, problems, dialogs, watch, launch, newContext, login, ensureAccounts, postJson, shareWith, uploadImage, purgeImage } = lib(args, { ignore: /status of (403|409)|ERR_INTERNET_DISCONNECTED/ });
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(require('os').tmpdir(), 'matcan-designer-check'));

const results = [];
let current = '';
const check = (name, ok, detail) => { results.push({ name: current + name, ok: !!ok, detail }); };
const { idle, raf2, state, nodeOf, openDesigner, createDesign, geometry, handleCentre, drag, selectIds, pressTool, quick, waitState, svgText, near, openPanel, touchDrag } = E;

const snap = (page, on) => page.evaluate(v => { window.DtDesigner.app.snapping = v; }, on);
const elementOf = (page, id) => nodeOf(page, id);
async function shot(page, name) {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, name);
  await page.screenshot({ path: file });
  console.log('screenshot ' + file);
  return file;
}
/** Puts the text into the inline editor of the selected text element and commits with Ctrl+Enter. */
async function typeInto(page, text) {
  await page.waitForSelector('.dt-textedit');
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Control+Enter');
  await idle(page);
}

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const context = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await context.newPage();
  watch(page, 'designer');
  if (process.env.DT_DEBUG) { page.on('console', m => console.log('console:', m.type(), m.text().slice(0, 300))); }
  if (!await login(page, accounts.designer)) { throw new Error('Anmeldung des Gestalters fehlgeschlagen.'); }

  // ---------------------------------------------------------------------------------------- 1. a new design (one click), the page
  current = 'create: ';
  const made = await createDesign(page, postJson, { preset: 'label-150x100' });
  const designId = made.id;
  await openDesigner(page, base, designId);
  let s = await state(page);
  check('the designer opens a new 150 x 100 mm design with one empty page', s.doc.width === 150 && s.doc.height === 100 && s.doc.unit === 'mm' && s.elements.length === 0 && s.pages.length === 1);
  check('the state says saved', s.saveState === 'saved' && (await page.textContent('#dt-state-text')).trim() === 'Alle Änderungen gespeichert');
  check('the page is drawn at the fitted zoom', (await page.evaluate(() => document.getElementById('dt-sheet').getBoundingClientRect().width)) > 300);
  check('the toolbar shows the page', (await page.getAttribute('#dt-ctx', 'data-kind')) === 'page');

  // ---------------------------------------------------------------------------------------- 2. text with a placeholder, fields in the Daten panel
  current = 'text: ';
  await openPanel(page, 'text');
  await page.click('.dt-textadd__btn[data-add="body"]');
  await typeInto(page, '{{Name}}');
  s = await state(page);
  const text = s.elements.find(e => e.type === 'text');
  const textId = text.id;
  check('a text element with {{Name}}', !!text && text.text === '{{Name}}', text && text.text);
  check('the placeholder without a field is reported in the bar and on the rail', await page.isVisible('#dt-warnbar') && (await page.textContent('#dt-warnbar')).includes('Name') && await page.isVisible('.dt-rail__btn[data-panel="data"] .dt-rail__badge'));
  await page.click('#dt-warnbar button');
  await page.waitForFunction(() => window.DtDesigner.panels.current() === 'data');
  await page.click('.dt-fieldwarn button:has-text("Feld anlegen")');
  await idle(page);
  s = await state(page);
  check('field Name created from the warning', s.fields.some(f => f.key === 'Name'));
  await page.fill('[aria-label="Beispielwert für Name"]', 'Holunderblüte');
  await idle(page);
  check('the sample value is drawn', (await svgText(page)).includes('Holunderblüte'), await svgText(page));
  check('the warning is gone', !(await page.isVisible('#dt-warnbar')));
  await page.click('button:has-text("Neues Feld")');
  await page.fill('.dt-fieldform--new input[aria-label="Schlüssel"]', 'Preis');
  await page.selectOption('.dt-fieldform--new select[aria-label="Art"]', 'price');
  await page.fill('.dt-fieldform--new input[aria-label="Beispielwert"]', '2.99');
  await page.click('.dt-fieldform--new button:has-text("Feld anlegen")');
  s = await state(page);
  const priceField = s.fields.find(f => f.key === 'Preis');
  check('field Preis (price) created with 2 decimals', !!priceField && priceField.type === 'price' && priceField.decimals === 2);
  await selectIds(page, [textId]);
  await page.click('.dt-field:has(.dt-field__key:text-is("Preis")) .dt-field__insert');
  await idle(page);
  check('"In Text einfügen" appends {{Preis}}', (await nodeOf(page, textId)).text === '{{Name}} {{Preis}}');
  check('price formatted as 2,99', (await svgText(page)).includes('2,99'), await svgText(page));
  // a placeholder inserted while the text is edited goes in at the caret
  await page.dblclick('#dt-page svg text >> nth=0').catch(async () => { const g = await geometry(page, textId); await page.mouse.dblclick(g.cx, g.cy); });
  await page.waitForSelector('.dt-textedit');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Preis: ');
  await page.click('.dt-field:has(.dt-field__key:text-is("Preis")) .dt-field__insert');
  await page.keyboard.press('Control+Enter');
  await idle(page);
  check('while editing, the button inserts at the caret', (await nodeOf(page, textId)).text === 'Preis: {{Preis}}', (await nodeOf(page, textId)).text);
  await page.evaluate(id => window.DtDesigner.app.setProps([id], { text: '{{Name}} {{Preis}}' }, { merge: false }), textId);

  // ---------------------------------------------------------------------------------------- 3. an image from the library, bound to a field
  current = 'image: ';
  await openPanel(page, 'uploads');
  await page.click('button:has-text("Alle Medien")');
  await page.waitForSelector('dialog.dt-media[open]');
  await page.click('.dt-media__tab[data-tab="flags"]');
  await page.waitForSelector('.dt-media__tile[data-key="flag-de"]');
  await page.click('.dt-media__tile[data-key="flag-de"]');
  await page.waitForSelector('dialog.dt-media', { state: 'detached' });
  await idle(page);
  s = await state(page);
  const image = s.elements.find(e => e.type === 'image');
  check('a picture of the library becomes an image element with the asset', !!image && image.source && image.source.asset === 'flag-de');
  check('sized by aspect ratio, at most 40 % of the page', image && near(image.w / image.h, 1.5, 0.05) && image.w <= 60.01 && image.h <= 40.01, image && `${image.w} x ${image.h}`);
  check('the new image is selected', s.sel.length === 1 && s.sel[0] === image.id);
  const imageId = image.id;
  await rightClickNode(page, imageId);
  await page.locator('.dt-menu__item', { has: page.locator('.dt-menu__label', { hasText: /^Feld zuweisen/ }) }).click();
  await page.locator('.dt-menu[data-level="1"] .dt-menu__item', { has: page.locator('.dt-menu__label', { hasText: /^Neues Bildfeld/ }) }).click();
  await idle(page);
  const bound = await nodeOf(page, imageId);
  check('"Feld zuweisen" binds the image to a new image field', bound.source && bound.source.field === 'Bild1', JSON.stringify(bound.source));
  await openPanel(page, 'data');
  check('the field appears in the Daten panel with a thumbnail button for the sample', await page.isVisible('.dt-field:has(.dt-field__key:text-is("Bild1")) button:has-text("Beispielbild wählen")'));
  await page.click('.dt-field:has(.dt-field__key:text-is("Bild1")) button:has-text("Beispielbild wählen")');
  await page.waitForSelector('dialog.dt-media[open]');
  await page.click('.dt-media__tab[data-tab="flags"]');
  await page.waitForSelector('.dt-media__tile[data-key="flag-de"]');
  await page.click('.dt-media__tile[data-key="flag-de"]');
  await page.waitForSelector('dialog.dt-media', { state: 'detached' });
  await idle(page);
  check('the sample of a picture field is chosen in the media browser', (await state(page)).fields.find(f => f.key === 'Bild1').sample === 'flag-de');
  check('the bound image is drawn from the sample value', (await page.evaluate(() => document.querySelectorAll('#dt-page svg image').length)) === 1);

  // ---------------------------------------------------------------------------------------- 4. move, resize, rotate by pointer
  current = 'pointer: ';
  await snap(page, false);
  let g = await geometry(page, imageId);
  await drag(page, { x: g.cx, y: g.cy }, { x: g.cx + 60, y: g.cy + 40 });
  let e = await elementOf(page, imageId);
  check('move by 60 / 40 px', near(e.x - g.x, 60 / g.k, 0.05) && near(e.y - g.y, 40 / g.k, 0.05), `${(e.x - g.x).toFixed(2)} / ${(e.y - g.y).toFixed(2)} mm, expected ${(60 / g.k).toFixed(2)} / ${(40 / g.k).toFixed(2)}`);
  check('moving is one undo step', (await page.evaluate(() => window.DtDesigner.app.undoStack.length)) >= 1);
  g = await geometry(page, imageId);
  const se = await handleCentre(page, 'se');
  await drag(page, se, { x: se.x + 40, y: se.y + 20 }, { holdAfterDown: ['Shift'] });
  e = await elementOf(page, imageId);
  check('Shift keeps the aspect ratio while resizing', near(e.w / e.h, g.w / g.h, 0.02) && e.w > g.w, `${g.w.toFixed(2)}x${g.h.toFixed(2)} -> ${e.w.toFixed(2)}x${e.h.toFixed(2)}`);
  const rot = await handleCentre(page, 'rot');
  await drag(page, rot, { x: rot.x + 70, y: rot.y - 30 }, { holdAfterDown: ['Shift'] });
  e = await elementOf(page, imageId);
  check('rotating with Shift snaps to 15 degrees', e.rotation !== 0 && Math.abs(e.rotation / 15 - Math.round(e.rotation / 15)) < 1e-6, String(e.rotation));
  const rotated = e.rotation;
  await page.keyboard.press('Escape');
  g = await geometry(page, imageId);
  await page.mouse.click(g.cx, g.cy);
  check('click selects the rotated element (hit testing follows the rotation)', (await state(page)).sel[0] === imageId);

  // ---------------------------------------------------------------------------------------- 5. undo / redo
  current = 'history: ';
  const undoCount = await page.evaluate(() => window.DtDesigner.app.undoStack.length);
  await page.keyboard.press('Control+z');
  await idle(page);
  e = await elementOf(page, imageId);
  check('Ctrl+Z undoes the rotation (one step)', e.rotation === 0, String(e.rotation));
  check('the undo stack shrank by one', (await page.evaluate(() => window.DtDesigner.app.undoStack.length)) === undoCount - 1);
  await page.keyboard.press('Control+y');
  await idle(page);
  check('Ctrl+Y redoes it', (await elementOf(page, imageId)).rotation === rotated);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  await idle(page);
  check('Ctrl+Shift+Z redoes as well', (await elementOf(page, imageId)).rotation === rotated);
  check('undo and redo buttons follow the stacks', !(await page.isDisabled('#dt-undo')) && (await page.isDisabled('#dt-redo')));
  await page.click('#dt-undo');
  await page.click('#dt-redo');
  check('the top bar buttons undo and redo', (await elementOf(page, imageId)).rotation === rotated);

  // ---------------------------------------------------------------------------------------- 6. snapping and guides
  current = 'snap: ';
  await snap(page, true);
  await page.evaluate(id => window.DtDesigner.app.setProps([id], { rotation: 0 }, { merge: false }), imageId);
  await idle(page);
  g = await geometry(page, imageId);
  const target = { x: g.left + 75 * g.k + 3, y: g.cy };       // 3 px right of the page centre line: snaps (threshold 6 px)
  let guideSeen = false;
  await drag(page, { x: g.cx, y: g.cy }, { x: target.x, y: target.y }, {
    beforeUp: async () => { await page.waitForTimeout(120); guideSeen = (await page.evaluate(() => document.querySelectorAll('.dt-ov-guide').length)) > 0; },
  });
  e = await elementOf(page, imageId);
  check('the centre snaps to the page centre', near(e.x + e.w / 2, 75, 0.01), String(e.x + e.w / 2));
  check('a guide is visible while dragging', guideSeen);
  await snap(page, false);
  g = await geometry(page, imageId);
  await drag(page, { x: g.cx, y: g.cy }, { x: g.cx + 3, y: g.cy + 2 });
  check('switching snapping off (the magnet) lets the element go where the pointer goes', !near((await elementOf(page, imageId)).x + (await elementOf(page, imageId)).w / 2, 75, 0.001));
  await page.click('#dt-snap');
  check('the magnet button is the switch', (await page.getAttribute('#dt-snap', 'aria-pressed')) === 'true');

  // ---------------------------------------------------------------------------------------- 7. multi selection, align (Position page)
  current = 'align: ';
  await openPanel(page, 'elements');
  await page.click('.dt-tile[data-add="rect"]');
  await idle(page);
  const rectId = (await state(page)).sel[0];
  await snap(page, false);
  g = await geometry(page, rectId);
  await drag(page, { x: g.cx, y: g.cy }, { x: g.cx - 120, y: g.cy + 60 });
  const sheet = await page.evaluate(() => { const r = document.getElementById('dt-sheet').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  await page.keyboard.press('Escape');
  await drag(page, { x: sheet.l - 25, y: sheet.t - 25 }, { x: sheet.l + sheet.w + 25, y: sheet.t + sheet.h + 25 });
  s = await state(page);
  check('the marquee selects everything it touches', s.sel.length === s.elements.length && s.sel.length === 3, String(s.sel.length));
  await page.keyboard.press('Escape');
  await page.mouse.click((await geometry(page, rectId)).cx, (await geometry(page, rectId)).cy);
  await page.keyboard.down('Shift');
  const gi = await geometry(page, imageId);
  await page.mouse.click(gi.cx, gi.cy);
  await page.keyboard.up('Shift');
  s = await state(page);
  check('Shift+click adds to the selection', s.sel.length === 2, String(s.sel.length));
  await page.click('#dt-ctx button:has-text("Position")');
  await page.waitForFunction(() => document.getElementById('dt-panel-title').textContent.trim() === 'Position');
  await page.click('#dt-panel .mat-seg__btn:has-text("An Auswahl")');
  await page.click('#dt-panel [data-align="left"]');
  await idle(page);
  const boxes = (await state(page)).elements.filter(e2 => [rectId, imageId].includes(e2.id));
  check('align left puts both left edges on one line', near(boxes[0].x, boxes[1].x, 0.01), boxes.map(b => b.x).join(' / '));
  await page.click('#dt-panel [data-align="middle"]');
  await idle(page);
  const mid = (await state(page)).elements.filter(e2 => [rectId, imageId].includes(e2.id));
  check('align middle puts both centres on one line', near(mid[0].y + mid[0].h / 2, mid[1].y + mid[1].h / 2, 0.01));
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await idle(page);
  await page.click('#dt-panel-back');

  // ---------------------------------------------------------------------------------------- 8. properties of the text in the toolbar
  current = 'properties: ';
  await page.keyboard.press('Escape');
  await page.evaluate(([i, r, tx]) => { const a = window.DtDesigner.app; a.setProps([i], { x: 5, y: 5 }, { merge: false }); a.setProps([r], { x: 110, y: 75 }, { merge: false }); a.setProps([tx], { x: 40, y: 62 }, { merge: false }); }, [imageId, rectId, textId]);
  await idle(page);
  await selectIds(page, [textId]);
  await page.click('#dt-ctx button[aria-label="Textfarbe"]');
  await page.fill('.dt-colorpop .dt-colour__hex', '#ff0000');
  await idle(page);
  check('hex colour changes the text colour', (await elementOf(page, textId)).color === '#ff0000');
  await page.keyboard.press('Escape');
  await page.click('#dt-ctx .dt-tb--font');
  await page.fill('.dt-fontpop input[type=search]', 'Montserrat');
  await page.click('.dt-fontlist__item');
  await idle(page);
  e = await elementOf(page, textId);
  check('the font picker sets the family', e.fontFamily === 'Montserrat', e.fontFamily);
  const weightChips = await page.$$eval('.dt-fontpop__weights .dt-chipbtn', b => b.map(x => x.textContent));
  check('the weights offered are those of the family (9 steps for a variable font)', weightChips.length === 9 && weightChips[0] === 'Thin' && weightChips[8] === 'Black', weightChips.join(','));
  await page.click('.dt-fontpop__weights .dt-chipbtn:text-is("Light")');
  check('a weight chip sets the weight', (await elementOf(page, textId)).fontWeight === 300);
  await page.keyboard.press('Escape');
  await page.fill('#dt-ctx .dt-tb__size input', '30');
  await page.keyboard.press('Enter');
  await idle(page);
  check('size in pt', (await elementOf(page, textId)).fontSize === 30);
  await pressTool(page, 'Textfeld');
  await page.waitForSelector('.dt-popover');
  await page.selectOption('.dt-popover select[aria-label="Passend machen"]', 'shrink');
  check('"Passend machen" (shrink to fit) is in the popover "Textfeld"', (await elementOf(page, textId)).fit === 'shrink' && await page.isVisible('.dt-popover input[aria-label="Kleinste Größe"]'));
  await page.click('.dt-popover .mat-seg__btn[aria-label="Unten"]');
  check('and the vertical alignment', (await elementOf(page, textId)).valign === 'bottom');
  await page.keyboard.press('Escape');
  await page.evaluate(id => window.DtDesigner.app.setProps([id], { fit: 'none', valign: 'top' }, { merge: false }), textId);
  // typing makes the box grow
  await page.evaluate(id => window.DtDesigner.app.setProps([id], { fontSize: 14, w: 60, h: 8 }, { merge: false }), textId);
  const hBefore = (await elementOf(page, textId)).h;
  const gt = await geometry(page, textId);
  if (process.env.DT_DEBUG) { console.log('DEBUG text', JSON.stringify(await elementOf(page, textId)).slice(0, 300), JSON.stringify(gt.rect), JSON.stringify((await state(page)).sel)); await shot(page, 'debug-text.png'); }
  await page.mouse.dblclick(gt.cx, gt.cy);
  await typeInto(page, 'Zeile eins\nZeile zwei\nZeile drei\nZeile vier');
  check('a text box grows to the height its text needs', (await elementOf(page, textId)).h > hBefore * 2, `${hBefore} -> ${(await elementOf(page, textId)).h}`);

  // ---------------------------------------------------------------------------------------- 9. layers
  current = 'layers: ';
  await page.evaluate(id => window.DtDesigner.app.setProps([id], { text: '{{Name}} {{Preis}}', h: 10 }, { merge: false }), textId);
  await openPanel(page, 'layers');
  check('three layers listed', (await page.$$('.dt-layer')).length === 3);
  await page.dblclick(`.dt-layer[data-id="${imageId}"] .dt-layer__name`);
  await page.fill('.dt-layer__input', 'Flagge');
  await page.keyboard.press('Enter');
  await idle(page);
  check('rename by double click', (await elementOf(page, imageId)).name === 'Flagge');
  await page.click(`.dt-layer[data-id="${imageId}"] .dt-layer__toggle[aria-label^="Sperren"]`);
  check('lock toggle', (await elementOf(page, imageId)).locked === true);
  await page.keyboard.press('Escape');
  g = await geometry(page, imageId);
  await page.mouse.click(g.cx, g.cy);
  check('a locked element can be selected on the canvas', (await state(page)).sel.join() === imageId);
  await page.keyboard.press('Escape');
  await page.click(`.dt-layer[data-id="${imageId}"]`);
  check('and through the layers panel', (await state(page)).sel.includes(imageId));
  await raf2(page);
  check('a locked selection: "Entsperren" in the small bar at it, with its word', (await quick(page, 'Entsperren').innerText()).trim() === 'Entsperren');
  await page.click(`.dt-layer[data-id="${imageId}"] .dt-layer__toggle[aria-label^="Entsperren"]`);
  await page.click(`.dt-layer[data-id="${imageId}"] .dt-layer__toggle[aria-label^="Ausblenden"]`);
  await idle(page);
  check('hiding a layer takes it off the page', (await elementOf(page, imageId)).hidden === true && !(await page.$('#dt-page [data-el-id="' + imageId + '"]')));
  await page.click(`.dt-layer[data-id="${imageId}"] .dt-layer__toggle[aria-label^="Einblenden"]`);
  const orderBefore = (await state(page)).elements.map(e2 => e2.id);
  await page.focus(`.dt-layer[data-id="${imageId}"] .dt-layer__grip`);
  await page.keyboard.press('ArrowUp');
  await idle(page);
  const orderAfter = (await state(page)).elements.map(e2 => e2.id);
  check('arrow up on the grip brings the layer forward', orderAfter.indexOf(imageId) === orderBefore.indexOf(imageId) + 1 || orderBefore.indexOf(imageId) === orderBefore.length - 1, orderBefore + ' -> ' + orderAfter);
  const grip = await page.$eval('.dt-layer >> nth=0', li => { const r = li.querySelector('.dt-layer__grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const lastRow = await page.$eval('.dt-layer >> nth=2', li => { const r = li.getBoundingClientRect(); return { x: r.left + 40, y: r.bottom - 2 }; });
  const topBefore = (await state(page)).elements.map(e2 => e2.id).reverse()[0];
  await drag(page, grip, lastRow);
  const bottomAfter = (await state(page)).elements[0].id;
  check('dragging a layer by its grip reorders', bottomAfter === topBefore, `${topBefore} -> bottom ${bottomAfter}`);

  // ---------------------------------------------------------------------------------------- 10. keyboard
  current = 'keyboard: ';
  await page.mouse.click(sheet.l - 30, sheet.t - 30);
  await page.keyboard.press('Control+a');
  check('Ctrl+A selects all', (await state(page)).sel.length === 3);
  await page.mouse.click(sheet.l - 30, sheet.t - 30);
  await page.evaluate(id => window.DtDesigner.app.select([id]), rectId);
  const rx = (await elementOf(page, rectId)).x;
  await page.keyboard.press('ArrowRight');
  check('arrow nudges by 0.5 mm', near((await elementOf(page, rectId)).x - rx, 0.5, 0.001));
  await page.keyboard.press('Shift+ArrowRight');
  check('Shift+arrow nudges by 5 mm', near((await elementOf(page, rectId)).x - rx, 5.5, 0.001));
  const count = (await state(page)).elements.length;
  await page.keyboard.press('Control+d');
  await idle(page);
  check('Ctrl+D duplicates', (await state(page)).elements.length === count + 1);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await idle(page);
  check('Ctrl+C / Ctrl+V pastes a copy', (await state(page)).elements.length === count + 2, String((await state(page)).elements.length));
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  await idle(page);
  check('Delete removes the selection, Ctrl+Z brings it back', (await state(page)).elements.length === count + 2);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await idle(page);
  await page.keyboard.press('Escape');
  check('Escape deselects', (await state(page)).sel.length === 0);
  const z0 = (await state(page)).zoom;
  await page.keyboard.press('+');
  const z1 = (await state(page)).zoom;
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  const z2 = (await state(page)).zoom;
  check('+ and - zoom', z1 > z0 && z2 < z1, `${z0} ${z1} ${z2}`);
  await page.keyboard.press('Control+0');
  check('Ctrl+0 fits the page', near((await state(page)).zoom, z0, 0.01));
  await page.keyboard.press('Control+1');
  check('Ctrl+1 is 100 %', near((await state(page)).zoom, 1, 0.001));
  await page.keyboard.press('Control+0');
  const wheelAt = await page.evaluate(() => { const r = document.getElementById('dt-viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(wheelAt.x, wheelAt.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  check('Ctrl+wheel zooms', (await state(page)).zoom > z0 * 1.2, String((await state(page)).zoom));
  await page.click('#dt-zoom-percent');
  await page.locator('.dt-menu__item', { has: page.locator('.dt-menu__label', { hasText: /^200 %$/ }) }).click();
  check('the percent menu sets a zoom', near((await state(page)).zoom, 2, 0.001));
  await page.$eval('#dt-zoom', r => { r.value = '50'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  check('the zoom slider sets a zoom', near((await state(page)).zoom, 0.5, 0.001));
  await page.click('#dt-zoom-fit');
  check('Einpassen fits the page again', near((await state(page)).zoom, z0, 0.01));
  await page.click('#dt-zoom-percent');
  await page.locator('.dt-menu__item', { has: page.locator('.dt-menu__label', { hasText: /^400 %$/ }) }).click();
  await page.keyboard.down('Space');
  const vp = await page.evaluate(() => { const r = document.getElementById('dt-viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const scrollA = await page.evaluate(() => { const v = document.getElementById('dt-viewport'); return [v.scrollLeft, v.scrollTop]; });
  await drag(page, vp, { x: vp.x - 80, y: vp.y - 50 });
  await page.keyboard.up('Space');
  const scrollB = await page.evaluate(() => { const v = document.getElementById('dt-viewport'); return [v.scrollLeft, v.scrollTop]; });
  await page.mouse.move(vp.x, vp.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(vp.x + 60, vp.y + 40, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  const scrollC = await page.evaluate(() => { const v = document.getElementById('dt-viewport'); return [v.scrollLeft, v.scrollTop]; });
  check('the middle mouse button pans the view', scrollC[0] < scrollB[0] || scrollC[1] < scrollB[1], `${scrollB} -> ${scrollC}`);
  check('Space + drag pans the view', scrollB[0] > scrollA[0] || scrollB[1] > scrollA[1], `${scrollA} -> ${scrollB}`);
  await page.click('#dt-zoom-fit');

  // ---------------------------------------------------------------------------------------- 11. inline text editing
  current = 'inline text: ';
  g = await geometry(page, textId);
  await page.mouse.dblclick(g.cx, g.cy);
  await page.waitForSelector('.dt-textedit');
  const taFont = await page.$eval('.dt-textedit', t => getComputedStyle(t).fontFamily);
  check('double click opens the editor over the element in its font', /Montserrat/.test(taFont), taFont);
  check('while editing the toolbar stays (text toolbar)', (await page.getAttribute('#dt-ctx', 'data-kind')) === 'text');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Neuer Text {{Name}} {{Preis}}');
  await page.keyboard.press('Control+b');
  await idle(page);
  check('Ctrl+B while typing toggles bold of the whole text', (await elementOf(page, textId)).fontWeight !== 300 && await page.isVisible('.dt-textedit'));
  await page.mouse.click(sheet.l - 30, sheet.t - 30);
  await idle(page);
  check('clicking outside commits', (await elementOf(page, textId)).text === 'Neuer Text {{Name}} {{Preis}}');
  await page.mouse.dblclick(g.cx, g.cy);
  await page.waitForSelector('.dt-textedit');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Zweiter Text');
  await page.keyboard.press('Escape');
  await idle(page);
  check('Escape ends the editing and keeps the text', (await elementOf(page, textId)).text === 'Zweiter Text' && !(await page.$('.dt-textedit')));
  await page.evaluate(id => window.DtDesigner.app.setProps([id], { text: 'Neuer Text {{Name}} {{Preis}}' }, { merge: false }), textId);

  // ---------------------------------------------------------------------------------------- 12. autosave, reload, persisted
  current = 'save: ';
  await waitState(page, 'saved', 15000);
  check('the changes were saved by themselves (no button)', !(await state(page)).dirty && !(await page.$('#dt-save')));
  check('the state says "Alle Änderungen gespeichert"', (await page.textContent('#dt-state-text')).trim() === 'Alle Änderungen gespeichert');
  const before = await state(page);
  const saved = await page.evaluate(async id => (await (await fetch('/api/designs/' + id)).json()), designId);
  check('the revision went up', saved.revision >= 2, String(saved.revision));
  check('the server holds the text', saved.document.pages[0].elements.some(e2 => e2.text === 'Neuer Text {{Name}} {{Preis}}'));
  let thumbStatus = 0;
  for (let i = 0; i < 24 && thumbStatus !== 200; i++) {
    thumbStatus = (await context.request.get(base + '/designs/' + designId + '/thumbnail.png')).status();
    if (thumbStatus !== 200) { await page.waitForTimeout(500); }
  }
  check('a thumbnail was posted after the save', thumbStatus === 200, String(thumbStatus));
  await page.reload();
  await page.waitForSelector('#dt-ds:not(.is-loading)');
  await idle(page);
  const after = await state(page);
  check('the document persisted after a reload', after.elements.length === before.elements.length && after.fields.length === before.fields.length && after.elements.some(e2 => e2.text === 'Neuer Text {{Name}} {{Preis}}'));
  check('the layer name persisted', after.elements.some(e2 => e2.name === 'Flagge'));

  // ---------------------------------------------------------------------------------------- 13. preview with a data list (Daten panel)
  current = 'preview: ';
  await page.goto(base + '/DataLists/Edit');
  await page.fill('#Input_Name', 'Designer-Check Liste');
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit].mat-btn--primary')]);
  const listId = Number(page.url().match(/DataLists\/Edit\/(\d+)/)[1]);
  await page.goto(`${base}/DataLists/Edit/${listId}?tab=columns`);
  await page.selectOption('form[action*="FromDesign"] select', String(designId));
  await Promise.all([page.waitForNavigation(), page.click('form[action*="FromDesign"] button[type=submit]')]);
  // an image that exists when the row is saved and is gone for good afterwards (a row may only name an image the person may use)
  const gone = await uploadImage(page, 'flag-xx');
  const rows = await page.evaluate(async ({ id, goneKey }) => {
    const grid = await (await fetch('/api/datalists/' + id + '/rows')).json();
    const token = document.querySelector('meta[name=dt-csrf]').content;
    const body = { revision: grid.revision, rows: [
      { id: null, values: { Name: 'Gouda', Preis: '3,49', Bild1: 'flag-nl' }, copies: 1, isActive: true },
      { id: null, values: { Name: 'Bergkäse', Preis: '4.25', Bild1: goneKey }, copies: 1, isActive: true },
      { id: null, values: { Name: 'Camembert', Preis: '2.19', Bild1: 'flag-fr' }, copies: 1, isActive: true },
    ] };
    const r = await fetch('/api/datalists/' + id + '/rows', { method: 'POST', headers: { 'Content-Type': 'application/json', RequestVerificationToken: token }, body: JSON.stringify(body) });
    return { status: r.status, columns: grid.columns.map(c => c.key) };
  }, { id: listId, goneKey: gone.key });
  await purgeImage(page, gone.id);
  check('the list has the columns of the design and three rows', rows.status === 200 && rows.columns.includes('Name') && rows.columns.includes('Preis') && rows.columns.includes('Bild1'), JSON.stringify(rows));
  await openDesigner(page, base, designId);
  await openPanel(page, 'data');
  check('the data selector is in the Daten panel, not in the top bar', await page.isVisible('#dt-panel select[aria-label="Daten für die Vorschau"]') && !(await page.$('#dt-data')));
  await page.selectOption('#dt-panel select[aria-label="Daten für die Vorschau"]', String(listId));
  await page.waitForFunction(() => /Zeile 1 von 3/.test(document.querySelector('#dt-panel .dt-rowinfo').textContent));
  await idle(page);
  check('row 1 is shown (Gouda, 3,49)', (await svgText(page)).includes('Gouda') && (await svgText(page)).includes('3,49'), await svgText(page));
  await page.click('#dt-panel button[aria-label="Nächste Zeile"]');
  await idle(page);
  check('next row: Bergkäse', (await svgText(page)).includes('Bergkäse') && /Zeile 2 von 3/.test(await page.textContent('#dt-panel .dt-rowinfo')));
  check('an unknown image key is reported', await page.isVisible('#dt-warnbar') && (await page.textContent('#dt-warnbar')).includes(gone.key), await page.textContent('#dt-warnbar'));
  await page.click('#dt-panel button[aria-label="Vorherige Zeile"]');
  await page.click('#dt-panel button[aria-label="Vorherige Zeile"]');
  await idle(page);
  check('the arrows wrap around', /Zeile 3 von 3/.test(await page.textContent('#dt-panel .dt-rowinfo')) && (await svgText(page)).includes('Camembert'));
  check('the link "Serienausgabe erstellen" takes the design and the chosen list along (also "Serie" in the top bar)', (await page.getAttribute('#dt-panel .dt-data__output', 'href')) === `/Outputs/Create?designId=${designId}&listId=${listId}` && (await page.getAttribute('#dt-series', 'href')) === `/Outputs/Create?designId=${designId}&listId=${listId}`);
  await page.selectOption('#dt-panel select[aria-label="Daten für die Vorschau"]', '');
  await idle(page);
  check('without a list only the design', (await page.getAttribute('#dt-panel .dt-data__output', 'href')) === `/Outputs/Create?designId=${designId}`);
  check('back to the sample values', (await svgText(page)).includes('Holunderblüte'));
  // the display condition of the selected element
  await selectIds(page, [textId]);
  await page.selectOption('#dt-panel select[aria-label="Anzeigebedingung"]', 'Bild1');
  check('the display condition is a field', (await elementOf(page, textId)).showIf === 'Bild1');
  await page.selectOption('#dt-panel select[aria-label="Anzeigebedingung"]', '');
  // renaming a field key renames the placeholders
  await page.click('button[aria-label="Feld Name bearbeiten"]');
  await page.fill('.dt-fieldform input[aria-label="Schlüssel"]', 'Kaesesorte');
  await page.keyboard.press('Tab');
  await idle(page);
  s = await state(page);
  check('renaming a field key renames its placeholders', s.fields.some(f => f.key === 'Kaesesorte') && s.elements.some(e2 => e2.text === 'Neuer Text {{Kaesesorte}} {{Preis}}'), s.elements.map(e2 => e2.text).join('|'));
  await page.fill('.dt-fieldform input[aria-label="Schlüssel"]', 'Bad Key');
  await page.keyboard.press('Tab');
  check('an invalid key is refused with a message', await page.isVisible('.dt-field__error') && (await state(page)).fields.some(f => f.key === 'Kaesesorte'));
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');

  // ---------------------------------------------------------------------------------------- 14. draft and offline
  current = 'draft: ';
  await waitState(page, 'saved', 15000);   // a page that is left with unsaved changes sends them with the last request: the next page must not race it
  await openDesigner(page, base, designId);
  await page.evaluate(() => { const a = window.DtDesigner.app; a.select([a.elements()[0].id]); a.nudge(4, 0); });
  const draftX = (await state(page)).elements[0].x;
  await page.waitForTimeout(1100);
  check('a draft is kept in localStorage', await page.evaluate(id => !!localStorage.getItem('dt-draft-' + id), designId));
  if (process.env.DT_DEBUG) { await page.evaluate(() => window.DtDesigner.app.on('state', s => console.log('STATE ' + s + ' online=' + navigator.onLine + ' t=' + Math.round(performance.now())))); }
  await context.setOffline(true);
  await page.waitForFunction(() => window.DtDesigner.app.saveState === 'offline' || window.DtDesigner.app.saveState === 'error', null, { timeout: 15000 });
  check('offline: the state says it is saved later', (await page.textContent('#dt-state-text')).includes('Offline – wird später gespeichert'));
  await context.setOffline(false);
  await waitState(page, 'saved', 20000);
  check('it saves by itself when the connection is back', !(await state(page)).dirty && near((await state(page)).elements[0].x, draftX, 0.001));
  check('the draft is cleared after the save', await page.evaluate(id => localStorage.getItem('dt-draft-' + id) === null, designId));
  // a draft of an unfinished session is offered
  await page.evaluate(id => { localStorage.setItem('dt-draft-' + id, JSON.stringify({ revision: window.DtDesigner.app.baseRevision, document: Object.assign({}, window.DtDesigner.app.doc, { width: 160 }), time: Date.now() })); }, designId);
  await page.reload();
  await page.waitForSelector('dialog[open]');
  check('the draft is offered on open', (await page.textContent('dialog[open]')).includes('Ungespeicherte Änderungen'));
  await page.click('dialog[open] button:has-text("Wiederherstellen")');
  await page.waitForSelector('#dt-ds:not(.is-loading)');
  await idle(page);
  check('restoring brings the unsaved version back (state: unsaved, saved by itself afterwards)', (await state(page)).doc.width === 160 && (await state(page)).dirty);
  await waitState(page, 'saved', 15000);
  await page.evaluate(() => window.DtDesigner.app.edit(function (d) { d.width = 150; }, { reason: 'page' }));
  await waitState(page, 'saved', 15000);

  // ---------------------------------------------------------------------------------------- 15. edit conflict, "Neu laden"
  current = 'conflict: ';
  const other = await context.newPage();
  watch(other, 'second tab');
  await openDesigner(other, base, designId);
  await other.evaluate(() => { const a = window.DtDesigner.app; a.select([a.elements()[0].id]); a.nudge(7, 0); });
  await waitState(other, 'saved', 15000);
  const theirX = (await state(other)).elements[0].x;
  await page.evaluate(() => { const a = window.DtDesigner.app; a.select([a.elements()[0].id]); a.nudge(-3, 0); });
  await page.waitForSelector('dialog[open]', { timeout: 15000 });
  check('the stale autosave opens the conflict dialog', (await page.textContent('dialog[open]')).includes('inzwischen geändert'));
  await Promise.all([page.waitForNavigation({ timeout: 15000 }), page.click('dialog[open] button:has-text("Neu laden")')]);
  await page.waitForSelector('#dt-ds:not(.is-loading)');
  await idle(page);
  check('"Neu laden" shows the version of the other person', near((await state(page)).elements[0].x, theirX, 0.001));
  check('and leaves no draft behind', await page.evaluate(id => localStorage.getItem('dt-draft-' + id) === null, designId));
  await other.close();

  // ---------------------------------------------------------------------------------------- 16. the viewer
  current = 'viewer: ';
  // the viewer is a member who may look at what the designer shares with them: the design and the list of the preview
  await shareWith(page, 'design', designId, accounts.viewer.email, 'View');
  await shareWith(page, 'datalist', listId, accounts.viewer.email, 'View');
  const viewerContext = await newContext(browser);
  const viewer = await viewerContext.newPage();
  watch(viewer, 'viewer');
  await login(viewer, accounts.viewer);
  await openDesigner(viewer, base, designId);
  check('the editor opens read-only', await viewer.evaluate(() => document.getElementById('dt-ds').classList.contains('is-readonly')));
  check('the name is read-only; the state says Nur ansehen', (await viewer.getAttribute('#dt-name', 'readonly')) !== null && (await viewer.textContent('#dt-state-text')).trim() === 'Nur ansehen');
  check('the tools of the panels are disabled', await viewer.isDisabled('.dt-tile[data-add="rect"]'));
  const vg = await geometry(viewer, (await state(viewer)).elements[0].id);
  const beforeV = JSON.stringify((await state(viewer)).elements);
  await drag(viewer, { x: vg.cx, y: vg.cy }, { x: vg.cx + 50, y: vg.cy + 50 });
  await viewer.keyboard.press('Delete');
  await viewer.keyboard.press('ArrowRight');
  check('dragging, Delete and arrows change nothing', JSON.stringify((await state(viewer)).elements) === beforeV);
  await openPanel(viewer, 'data');
  await viewer.selectOption('#dt-panel select[aria-label="Daten für die Vorschau"]', String(listId));
  await viewer.waitForFunction(() => /Zeile 1 von 3/.test(document.querySelector('#dt-panel .dt-rowinfo').textContent));
  check('the data preview still works for a viewer', await viewer.isVisible('#dt-panel .dt-rowctl'));
  await viewerContext.close();

  // ---------------------------------------------------------------------------------------- 17. every tool, the page (size, unit, background)
  current = 'tools: ';
  const toolsId = (await createDesign(page, postJson, { preset: 'label-150x100' })).id;
  await openDesigner(page, base, toolsId);
  const toolIds = {};
  await openPanel(page, 'text');
  for (const kind of ['body', 'subheading', 'heading']) {
    await page.click(`.dt-textadd__btn[data-add="${kind}"]`);
    await page.waitForSelector('.dt-textedit');
    await page.keyboard.press('Escape');
    await idle(page);
    toolIds[kind] = (await state(page)).sel[0];
  }
  await openPanel(page, 'elements');
  for (const kind of ['rect', 'ellipse', 'line', 'frame', 'strip', 'qr', 'ean13']) {
    await page.click(`.dt-tile[data-add="${kind}"]`);
    await idle(page);
    toolIds[kind] = (await state(page)).sel[0];
  }
  s = await state(page);
  const byId = id => s.elements.find(e2 => e2.id === id);
  check('ten tools add ten elements', s.elements.length === 10, String(s.elements.length));
  check('heading is bigger than the subheading and the body, bold, and centred', byId(toolIds.heading).fontSize > byId(toolIds.subheading).fontSize && byId(toolIds.subheading).fontSize > byId(toolIds.body).fontSize && byId(toolIds.heading).fontWeight === 700 && byId(toolIds.heading).align === 'center');
  check('rectangle and ellipse are shapes with a fill', byId(toolIds.rect).shape === 'rect' && byId(toolIds.ellipse).shape === 'ellipse' && !!byId(toolIds.rect).fill);
  check('a line has no height', byId(toolIds.line).shape === 'line' && byId(toolIds.line).h === 0);
  check('a frame is an empty image element', byId(toolIds.frame).type === 'image' && byId(toolIds.frame).source === null);
  check('an image strip has four empty slots', byId(toolIds.strip).items.length === 4 && byId(toolIds.strip).items.every(i => i === null));
  check('a QR code and an EAN-13 barcode', byId(toolIds.qr).type === 'qr' && byId(toolIds.ean13).type === 'barcode' && byId(toolIds.ean13).format === 'ean13');
  await page.evaluate(ids => {
    const a = window.DtDesigner.app;
    const put = (id, x, y, w, h) => a.setProps([id], { x, y, w, h }, { merge: false });
    put(ids.body, 4, 4, 40, 8); put(ids.subheading, 4, 14, 60, 10); put(ids.heading, 4, 26, 60, 14); put(ids.rect, 100, 4, 20, 14); put(ids.ellipse, 125, 4, 20, 14);
    put(ids.line, 70, 40, 40, 0); put(ids.frame, 4, 44, 30, 30); put(ids.strip, 4, 78, 70, 16); put(ids.qr, 80, 50, 24, 24); put(ids.ean13, 110, 50, 36, 20);
    a.select([]);
  }, toolIds);
  await idle(page);
  // the QR code and the barcode are drawn and their editing is in the toolbar
  check('the QR code and the barcode are drawn by the engine', await page.evaluate(ids => ids.every(id => document.querySelectorAll('#dt-page g[data-el-id="' + id + '"] path, #dt-page g[data-el-id="' + id + '"] rect').length > 0), [toolIds.qr, toolIds.ean13]));
  await selectIds(page, [toolIds.qr]);
  check('the QR toolbar has a value field', (await page.getAttribute('#dt-ctx', 'data-kind')) === 'qr' && await page.isVisible('#dt-ctx input[aria-label="Inhalt des QR-Codes"]'));
  await page.fill('#dt-ctx input[aria-label="Inhalt des QR-Codes"]', 'https://example.org/{{Name}}');
  check('typing the value changes the code', (await nodeOf(page, toolIds.qr)).value === 'https://example.org/{{Name}}');
  await selectIds(page, [toolIds.ean13]);
  await page.fill('#dt-ctx input[aria-label="Wert des Barcodes"]', '123');
  await idle(page);
  check('an invalid barcode value is explained in the toolbar', await page.isVisible('#dt-ctx .dt-tb__status') && (await page.textContent('#dt-ctx .dt-tb__status')).length > 5, await page.textContent('#dt-ctx .dt-tb__status'));
  await page.fill('#dt-ctx input[aria-label="Wert des Barcodes"]', '4006381333931');
  check('a valid value clears it', !(await page.isVisible('#dt-ctx .dt-tb__status')));
  // lines: two end handles and the rotate handle; the end handle makes it slanted
  await selectIds(page, [toolIds.line]);
  const lineHandles = await page.$$eval('[data-handle]', h => h.map(x => x.getAttribute('data-handle')).sort().join(','));
  check('a line has two end handles and the rotate handle', lineHandles === 'nw,rot,se', lineHandles);
  await snap(page, false);
  const lse = await handleCentre(page, 'se');
  await drag(page, lse, { x: lse.x + 30, y: lse.y + 40 });
  check('dragging the end handle changes the angle of the line', (await elementOf(page, toolIds.line)).h > 5);
  // two shapes resized together
  await selectIds(page, [toolIds.rect, toolIds.ellipse]);
  const before2 = [await elementOf(page, toolIds.rect), await elementOf(page, toolIds.ellipse)];
  const groupSe = await handleCentre(page, 'se');
  await drag(page, groupSe, { x: groupSe.x + 40, y: groupSe.y + 20 });
  const after2 = [await elementOf(page, toolIds.rect), await elementOf(page, toolIds.ellipse)];
  check('a handle of a multi selection scales every selected element', after2[0].w > before2[0].w && after2[1].w > before2[1].w && after2[1].x > before2[1].x);
  // hide: an element that is hidden is not drawn and cannot be hit
  const heading = await geometry(page, toolIds.heading);
  await page.evaluate(id => window.DtDesigner.app.toggleHidden([id]), toolIds.heading);
  await idle(page);
  check('a hidden element is not drawn', !(await page.$('#dt-page [data-el-id="' + toolIds.heading + '"]')));
  await page.evaluate(() => window.DtDesigner.app.select([]));
  await page.mouse.click(heading.cx, heading.cy);
  check('and cannot be selected', !(await state(page)).sel.includes(toolIds.heading));
  await page.evaluate(id => window.DtDesigner.app.toggleHidden([id]), toolIds.heading);
  // the page: size and unit through "Größe ändern", the background colour
  await page.evaluate(() => window.DtDesigner.app.select([]));
  await raf2(page);
  await page.click('#dt-ctx button:has-text("Größe ändern")');
  await page.waitForSelector('dialog.dt-resizedlg[open]');
  await page.fill('dialog.dt-resizedlg .dt-grid3 input[aria-label="Breite"]', '800');
  await page.fill('dialog.dt-resizedlg .dt-grid3 input[aria-label="Höhe"]', '600');
  await page.selectOption('dialog.dt-resizedlg .dt-grid3 select', 'px');
  const xMm = (await elementOf(page, toolIds.rect)).x;
  await page.click('dialog.dt-resizedlg button[data-value="ok"]');
  await page.waitForSelector('dialog.dt-resizedlg', { state: 'detached' });
  await idle(page);
  s = await state(page);
  check('a custom size in px converts the page and scales the content', s.doc.unit === 'px' && s.doc.width === 800 && s.doc.height === 600 && s.elements.find(e2 => e2.id === toolIds.rect).x > xMm, `${s.doc.width}x${s.doc.height} ${s.doc.unit}`);
  await page.keyboard.press('Control+z');
  await idle(page);
  check('and one undo takes it back', (await state(page)).doc.unit === 'mm' && (await state(page)).doc.width === 150);
  await page.click('#dt-ctx button[aria-label="Hintergrundfarbe"]');
  await page.fill('.dt-colorpop .dt-colour__hex', '#ffeecc');
  await idle(page);
  check('the background colour', (await state(page)).pages[0].background.color === '#ffeecc');
  await page.keyboard.press('Escape');
  await waitState(page, 'saved', 15000);
  await page.reload();
  await page.waitForSelector('#dt-ds:not(.is-loading)');
  await idle(page);
  s = await state(page);
  check('the tools design saves and reloads with its empty slots, the code values and the frame', s.elements.some(e2 => e2.type === 'imageStrip' && e2.items.length === 4 && e2.items[0] === null) && s.elements.some(e2 => e2.type === 'qr' && e2.value.includes('example.org')) && s.elements.some(e2 => e2.type === 'image' && e2.source === null));

  // ---------------------------------------------------------------------------------------- 18. the demo label (docs/PLAN.md 1.2)
  current = 'demo: ';
  const demoId = (await createDesign(page, postJson, { preset: 'price-tag' })).id;
  const posted = await page.evaluate(async ({ id, doc }) => {
    const got = await (await fetch('/api/designs/' + id)).json();
    const r = await fetch('/api/designs/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json', RequestVerificationToken: document.querySelector('meta[name=dt-csrf]').content }, body: JSON.stringify({ revision: got.revision, document: doc }) });
    return { status: r.status, body: await r.json() };
  }, { id: demoId, doc: demoDocument() });
  check('the server accepts the demo document', posted.status === 200 && posted.body.warnings.length === 0, JSON.stringify(posted.body.warnings || posted.body));
  await page.goto(base + '/DataLists/Edit');
  await page.fill('#Input_Name', 'Käsetheke (Beispiel, Check)');
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit].mat-btn--primary')]);
  const demoList = Number(page.url().match(/DataLists\/Edit\/(\d+)/)[1]);
  await page.goto(`${base}/DataLists/Edit/${demoList}?tab=columns`);
  await page.selectOption('form[action*="FromDesign"] select', String(demoId));
  await Promise.all([page.waitForNavigation(), page.click('form[action*="FromDesign"] button[type=submit]')]);
  await page.evaluate(async ({ id, rowsData }) => {
    const grid = await (await fetch('/api/datalists/' + id + '/rows')).json();
    const body = { revision: grid.revision, rows: rowsData.map(values => ({ id: null, values, copies: 1, isActive: true })) };
    await fetch('/api/datalists/' + id + '/rows', { method: 'POST', headers: { 'Content-Type': 'application/json', RequestVerificationToken: document.querySelector('meta[name=dt-csrf]').content }, body: JSON.stringify(body) });
  }, { id: demoList, rowsData: demoRows() });
  await openDesigner(page, base, demoId);
  await page.evaluate(() => { localStorage.removeItem('dt-preview-' + window.DtDesigner.app.id); });
  await page.waitForTimeout(600);
  check('the demo label is drawn: name, price, three seals in the strip', (await svgText(page)).includes('Holunderblüte') && (await svgText(page)).includes('2,99') && (await page.evaluate(() => document.querySelectorAll('#dt-page svg image').length)) === 4);
  await page.keyboard.press('Escape');
  await shot(page, 'designer-1440-demo.png');
  const nameEl = (await state(page)).elements.find(e2 => e2.name === 'Name');
  await page.evaluate(id => window.DtDesigner.app.select([id]), nameEl.id);
  await idle(page);
  await shot(page, 'designer-1440-demo-selection.png');
  await openPanel(page, 'data');
  await page.selectOption('#dt-panel select[aria-label="Daten für die Vorschau"]', String(demoList));
  await page.waitForFunction(() => /Zeile 1 von 4/.test(document.querySelector('#dt-panel .dt-rowinfo').textContent));
  await page.click('#dt-panel button[aria-label="Nächste Zeile"]');
  await page.click('#dt-panel button[aria-label="Nächste Zeile"]');
  await idle(page);
  check('with the list: Bergkäse hides the empty seals', (await svgText(page)).includes('Bergkäse') && (await page.evaluate(() => document.querySelectorAll('#dt-page svg image').length)) === 3);
  await shot(page, 'designer-1440-demo-data.png');
  await page.click('#dt-panel button[aria-label="Nächste Zeile"]');
  await idle(page);
  check('Camembert hides the rows without values', !(await svgText(page)).includes('GEREIFT'), await svgText(page));
  await page.selectOption('#dt-panel select[aria-label="Daten für die Vorschau"]', '');
  // the demo label survives engine, toolbar and save: a text of it is edited with the font list (the shrink-to-fit stays)
  await selectIds(page, [nameEl.id]);
  check('"Name" keeps shrink-to-fit and the bottom alignment', (await nodeOf(page, nameEl.id)).fit === 'shrink' && (await nodeOf(page, nameEl.id)).valign === 'bottom');
  await page.click('#dt-ctx .dt-tb--font');
  await page.waitForSelector('.dt-fontlist__item');
  check('the font list shows the family of the label selected', await page.isVisible('.dt-fontlist__item[aria-selected="true"]'));
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------------------------------------- 19. tablet with touch (1024 x 768)
  current = 'tablet: ';
  const tabletContext = await newContext(browser, { viewport: { width: 1024, height: 768 }, hasTouch: true, deviceScaleFactor: 1 });
  const tablet = await tabletContext.newPage();
  watch(tablet, 'tablet');
  await login(tablet, accounts.designer);
  await openDesigner(tablet, base, demoId);
  check('the browser reports a coarse pointer', await tablet.evaluate(() => matchMedia('(pointer: coarse)').matches));
  check('1024 px shows rail, panel and canvas', await tablet.isVisible('#dt-rail') && await tablet.isVisible('#dt-panel'));
  check('the canvas is wide enough to work in', (await tablet.evaluate(() => document.getElementById('dt-viewport').getBoundingClientRect().width)) >= 480);
  await shot(tablet, 'designer-1024-touch.png');
  const tg = await geometry(tablet, nameEl.id);
  await tablet.touchscreen.tap(tg.cx, tg.cy);
  await idle(tablet);
  check('a tap selects the element', (await state(tablet)).sel.length === 1);
  await shot(tablet, 'designer-1024-touch-selection.png');
  const cdp = await tabletContext.newCDPSession(tablet);
  const priceEl = (await state(tablet)).elements.find(e2 => e2.name === 'Euro');
  await tablet.evaluate(id => window.DtDesigner.app.select([id]), priceEl.id);
  const pg = await geometry(tablet, priceEl.id);
  await snap(tablet, false);
  await touchDrag(cdp, { x: pg.cx, y: pg.cy }, { x: pg.cx - 40, y: pg.cy + 30 });
  await idle(tablet);
  const moved = await elementOf(tablet, priceEl.id);
  check('a finger drags an element', moved.x < priceEl.x - 3, priceEl.x + ' -> ' + moved.x);
  const z = (await state(tablet)).zoom;
  const c0 = { x: 700, y: 380 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c0.x - 40, y: c0.y, id: 1 }, { x: c0.x + 40, y: c0.y, id: 2 }] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c0.x - 40 - i * 12, y: c0.y, id: 1 }, { x: c0.x + 40 + i * 12, y: c0.y, id: 2 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('two fingers pinch to zoom', (await state(tablet)).zoom > z * 1.4, z + ' -> ' + (await state(tablet)).zoom);
  await tabletContext.close();

  // ---------------------------------------------------------------------------------------- 20. phone (390 x 844)
  current = 'phone: ';
  const phoneContext = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const phone = await phoneContext.newPage();
  watch(phone, 'phone');
  await login(phone, accounts.designer);
  await openDesigner(phone, base, demoId);
  check('no horizontal scroll', await phone.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  const pageBox = await phone.evaluate(() => { const r = document.getElementById('dt-sheet').getBoundingClientRect(); return { l: r.left, w: r.width, vw: innerWidth }; });
  check('the label fits the screen', pageBox.l >= 0 && pageBox.l + pageBox.w <= pageBox.vw + 1, JSON.stringify(pageBox));
  await phone.tap('.dt-tabbar__btn[data-panel="layers"]');
  await phone.tap('#dt-tabbar-more');
  await phone.locator('.dt-menu__item', { has: phone.locator('.dt-menu__label', { hasText: /^Daten \(Zusatz\)$/ }) }).tap();
  await phone.waitForFunction(() => window.DtDesigner.panels.current() === 'data');
  await phone.selectOption('#dt-panel select[aria-label="Daten für die Vorschau"]', String(demoList));
  await phone.waitForFunction(() => /Zeile 1 von 4/.test(document.querySelector('#dt-panel .dt-rowinfo').textContent));
  await phone.tap('#dt-panel button[aria-label="Nächste Zeile"]');
  await idle(phone);
  check('the data preview works on a phone', (await svgText(phone)).includes('Alter Gouda'));
  await shot(phone, 'designer-390-data.png');
  await phone.tap('#dt-panel-close');
  const pe = await geometry(phone, nameEl.id);
  await phone.touchscreen.tap(pe.cx, pe.cy);
  await idle(phone);
  check('an element can be selected on a phone', (await state(phone)).sel.length === 1 && (await phone.getAttribute('#dt-ctx', 'data-kind')) === 'text');
  await shot(phone, 'designer-390-selection.png');
  await phoneContext.close();

  // ---------------------------------------------------------------------------------------- 21. what a click means, one undo per action, no empty texts (a design of its own)
  const fineContext = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const fine = await fineContext.newPage();
  watch(fine, 'fine');
  await login(fine, accounts.designer);
  await openDesigner(fine, base, (await createDesign(fine, postJson, { preset: 'custom', width: 150, height: 100, unit: 'mm' })).id);
  /** Puts elements on the empty page (each { kind, ...properties }) and resolves their ids. */
  const lay = (p, list) => p.evaluate(async items => {
    const app = window.DtDesigner.app;
    app.deleteIds(app.elements().map(e => e.id));
    const made = items.map(({ kind, ...rest }) => app.addElement(kind, rest));
    app.select([]);
    await window.DtDesigner.canvas.whenIdle();
    return made;
  }, list);
  /** What a click `px` screen pixels beside a point of the page means: the id of the element or null. */
  const hitAt = (p, x, y, dx, dy) => p.evaluate(a => { const D = window.DtDesigner; const k = D.app.scale(); const h = D.canvas.hitDeep({ x: a.x + a.dx / k, y: a.y + a.dy / k }, {}); return h ? h.node.id : null; }, { x, y, dx: dx || 0, dy: dy || 0 });

  current = 'hit testing: ';
  // lines of text without a gap, each only a few pixels high, the lower one in front of the upper one
  const lineH = 1.6;
  const lines = await lay(fine, [0, 1, 2, 3, 4, 5].map(i => ({ kind: 'text', text: 'Zeile ' + i, x: 20, y: 20 + i * lineH, w: 60, h: lineH, fontSize: 3 })));
  const lineHits = [];
  for (let i = 0; i < lines.length; i++) { lineHits.push(await hitAt(fine, 50, 20 + (i + 0.5) * lineH)); }
  check('the middle of a small line of text hits that line, not its neighbour', lineHits.join() === lines.join(), lineHits.join() + ' / ' + lines.join());
  const pair = await lay(fine, [{ kind: 'rect', x: 20, y: 20, w: 30, h: 10 }, { kind: 'rect', x: 20, y: 31.2, w: 30, h: 10 }]);
  check('between two elements the nearer one counts, not the one in front', await hitAt(fine, 35, 30, 0, 2) === pair[0] && await hitAt(fine, 35, 31.2, 0, -2) === pair[1]);
  const small = await lay(fine, [
    { kind: 'rect', x: 10, y: 10, w: 120, h: 80 }, { kind: 'star', x: 30, y: 30, w: 5, h: 5 }, { kind: 'line', x: 60, y: 40, w: 40, h: 0 }, { kind: 'text', text: 'klein', x: 30, y: 60, w: 20, h: 4, fontSize: 9 },
    { kind: 'ellipse', x: 90, y: 60, w: 20, h: 20, fill: null, stroke: '#000000', strokeWidth: 1 }, { kind: 'text', text: 'gedreht', x: 60, y: 60, w: 20, h: 4, fontSize: 9, rotation: 90 },
  ]);
  check('3 px beside a small thing on a big area: the small thing (star, line, text, ring, turned text)', await hitAt(fine, 35, 32.5, 3) === small[1] && await hitAt(fine, 80, 40, 0, 3) === small[2]
    && await hitAt(fine, 40, 60, 0, -3) === small[3] && await hitAt(fine, 100, 60, 0, 3) === small[4] && await hitAt(fine, 68, 62, -3) === small[5]);
  check('and further away the area itself, also in the middle of the ring', await hitAt(fine, 35, 32.5, 12) === small[0] && await hitAt(fine, 80, 40, 0, 12) === small[0] && await hitAt(fine, 100, 70) === small[0]);
  await fine.evaluate(async id => { const D = window.DtDesigner; D.app.setProps([id], { locked: true }, { merge: false }); await D.canvas.whenIdle(); }, small[1]);
  check('a small locked element in front of a large one is hit, the large one beside it', await hitAt(fine, 32.5, 32.5) === small[1] && await hitAt(fine, 45, 32.5) === small[0]);
  const inGroup = await fine.evaluate(async ids => { const D = window.DtDesigner; D.app.select(ids); D.app.group(); const g = D.app.sel[0]; D.app.setProps([g], { rotation: 90 }, { merge: false }); D.app.select([]); await D.canvas.whenIdle(); return g; }, (await lay(fine, [
    { kind: 'text', text: 'oben', x: 40, y: 40, w: 30, h: lineH, fontSize: 3 }, { kind: 'text', text: 'unten', x: 40, y: 40 + lineH, w: 30, h: lineH, fontSize: 3 }])));
  const inner = await fine.evaluate(id => { const D = window.DtDesigner; const g = D.app.element(id); return g.children.map(c => { const at = D.toWorld([g], { x: c.x + c.w / 2, y: c.y + c.h / 2 }); return { id: c.id, x: at.x, y: at.y }; }); }, inGroup);
  check('the same inside a turned group', await hitAt(fine, inner[0].x, inner[0].y) === inner[0].id && await hitAt(fine, inner[1].x, inner[1].y) === inner[1].id);

  current = 'one undo: ';
  const sized = (await lay(fine, [{ kind: 'text', text: 'Ein Text, der in einem schmalen Kasten viele Zeilen braucht', x: 40, y: 20, w: 60, h: 20, fontSize: 18 }]))[0];
  await selectIds(fine, [sized]);
  await raf2(fine);
  const corner = await handleCentre(fine, 'se');
  const start = await nodeOf(fine, sized);
  const undoBefore = await fine.evaluate(() => window.DtDesigner.app.undoStack.length);
  await drag(fine, corner, { x: corner.x - 170, y: corner.y - 60 });
  await idle(fine);
  const dragged = await nodeOf(fine, sized);
  check('dragging the corner of a text leaves a box that holds the text', dragged.w < 45 && dragged.h >= await fine.evaluate(e => window.DtDesigner.canvas.neededTextHeight(e), dragged) - 0.02, `${dragged.w} x ${dragged.h}`);
  await fine.keyboard.press('Control+z');
  await idle(fine);
  const undone = await nodeOf(fine, sized);
  check('and one undo takes it back completely', undone.w === start.w && undone.h === start.h && (await fine.evaluate(() => window.DtDesigner.app.undoStack.length)) === undoBefore, `${undone.w} x ${undone.h}`);
  const grown = (await lay(fine, [{ kind: 'text', text: 'kurz', x: 40, y: 20, w: 40, h: 10, fontSize: 18 }]))[0];
  await fine.evaluate(id => window.DtDesigner.canvas.startTextEdit(id), grown);
  await typeInto(fine, 'ein langer Text, für den der Kasten wachsen muss');
  const typed = await nodeOf(fine, grown);
  await fine.keyboard.press('Control+z');
  await idle(fine);
  const untyped = await nodeOf(fine, grown);
  check('typing a long text and the taller box are one step', typed.h > 10 && untyped.text === 'kurz' && untyped.h === 10, `${typed.h} -> ${untyped.text} ${untyped.h}`);

  current = 'text handles: ';
  const names = p => p.$$eval('[data-handle]', l => l.map(h => h.getAttribute('data-handle')).sort().join());
  const undoSize = p => p.evaluate(() => window.DtDesigner.app.undoStack.length);
  /** The lines of a text as they are drawn, and the drawn font size (user units). */
  const drawn = (p, id) => p.evaluate(i => { const t = document.querySelector(`#dt-page [data-el-id="${i}"] text`); return { lines: Array.from(t.querySelectorAll('tspan')).map(x => x.textContent).join('|'), size: Number(t.getAttribute('font-size')) }; }, id);
  /** Drags a handle by screen pixels (Alt = no snapping) and says what the badge showed before the release. */
  const pull = async (p, name, dx, dy) => { const c = await handleCentre(p, name); let badge = ''; await drag(p, c, { x: c.x + dx, y: c.y + dy }, { hold: ['Alt'], beforeUp: async () => { await raf2(p); badge = await p.evaluate(() => (document.querySelector('.dt-ov-badge text') || {}).textContent || ''); } }); await idle(p); return badge; };
  const para = (await lay(fine, [{ kind: 'text', text: 'Ein Text, der in einem schmalen Kasten viele Zeilen braucht', x: 40, y: 20, w: 50, h: 24, fontSize: 18, outline: { color: '#ff0000', width: 1 } }]))[0];
  await selectIds(fine, [para]);
  check('a text has corners and side handles, none above and below', await names(fine) === 'e,ne,nw,rot,se,sw,w', await names(fine));
  const p0 = await nodeOf(fine, para); const l0 = await drawn(fine, para); const n0 = await undoSize(fine);
  const badge = await pull(fine, 'se', 120, 60);
  const p1 = await nodeOf(fine, para); const l1 = await drawn(fine, para);
  check('a corner scales the font size with the box and keeps the line breaks', p1.fontSize > 20 && near(p1.fontSize / p0.fontSize, p1.w / p0.w, 0.02) && near(p1.h / p0.h, p1.w / p0.w, 0.02) && l1.lines === l0.lines && l0.lines.includes('|'), JSON.stringify([p1.fontSize, p1.w, p1.h, l0.lines, l1.lines]));
  check('its effects grow along', near(p1.outline.width, p1.fontSize / p0.fontSize, 0.05), String(p1.outline.width));
  check('the badge names the font size', new RegExp('^' + String(p1.fontSize).replace('.', ',') + '\\s?pt$').test(badge), badge);
  check('the opposite corner stays and it is one undo step', near(p1.x, p0.x, 0.01) && near(p1.y, p0.y, 0.01) && await undoSize(fine) === n0 + 1);
  await pull(fine, 'e', -160, 0);
  const p2 = await nodeOf(fine, para); const l2 = await drawn(fine, para);
  check('a side handle keeps the font size, wraps the text anew and the box follows in height', p2.fontSize === p1.fontSize && p2.w < p1.w - 10 && p2.h > p1.h + 5 && l2.lines.split('|').length > l1.lines.split('|').length && p2.h >= await fine.evaluate(e => window.DtDesigner.canvas.neededTextHeight(e), p2) - 0.02, JSON.stringify([p2.w, p2.h, l2.lines]));
  check('the growing of the box belongs to the same undo step', await undoSize(fine) === n0 + 2);
  await fine.keyboard.press('Control+z'); await idle(fine);
  const back1 = await nodeOf(fine, para);
  await fine.keyboard.press('Control+z'); await idle(fine);
  const back0 = await nodeOf(fine, para);
  check('two undos lead back over both states', back1.w === p1.w && back1.h === p1.h && back1.fontSize === p1.fontSize && back0.w === p0.w && back0.h === p0.h && back0.fontSize === p0.fontSize && back0.outline.width === 1);
  const shrinkId = (await lay(fine, [{ kind: 'text', text: 'Ein Text, der schrumpfen muss, weil er für seinen Kasten zu lang ist', x: 40, y: 20, w: 50, h: 14, fontSize: 24, minFontSize: 6, fit: 'shrink' }]))[0];
  await selectIds(fine, [shrinkId]);
  const s0 = await nodeOf(fine, shrinkId); const d0 = await drawn(fine, shrinkId);
  await pull(fine, 'se', 150, 42);
  const s1 = await nodeOf(fine, shrinkId); const d1 = await drawn(fine, shrinkId);
  check('a text that shrinks to fit: size and minimum scale, the drawn text too, same line breaks', s1.fontSize > s0.fontSize * 1.2 && near(s1.minFontSize / s0.minFontSize, s1.fontSize / s0.fontSize, 0.06) && near(d1.size / d0.size, s1.w / s0.w, 0.06) && d1.lines === d0.lines, JSON.stringify([s1.fontSize, s1.minFontSize, d0, d1]));
  const mixed = await lay(fine, [{ kind: 'rect', x: 20, y: 20, w: 60, h: 30, fill: '#1fb3d6' }, { kind: 'text', text: 'Zwei Zeilen Text in der Gruppe', x: 25, y: 25, w: 40, h: 20, fontSize: 14 }]);
  await selectIds(fine, mixed);
  check('several with a text among them: corners only', /^ne,nw,(rot,)?se,sw$/.test(await names(fine)), await names(fine));
  const m0 = await drawn(fine, mixed[1]);
  await pull(fine, 'se', 100, 50);
  const m1 = await nodeOf(fine, mixed[1]);
  check('the text of a multiple selection scales with it', near(m1.fontSize / 14, m1.w / 40, 0.02) && m1.fontSize > 16 && (await drawn(fine, mixed[1])).lines === m0.lines, JSON.stringify([m1.fontSize, m1.w]));
  await fine.keyboard.press('Control+g'); await idle(fine);
  const groupId = (await state(fine)).sel[0];
  const beforeGroup = await undoSize(fine);
  await pull(fine, 'nw', 90, 45);
  const m2 = await fine.evaluate(([g, t]) => window.DtDesigner.app.element(g).children.find(c => c.id === t), [groupId, mixed[1]]);
  check('and in a group, in one undo step', near(m2.fontSize / m1.fontSize, m2.w / m1.w, 0.02) && m2.fontSize < m1.fontSize - 1 && (await drawn(fine, mixed[1])).lines === m0.lines && await undoSize(fine) === beforeGroup + 1, JSON.stringify([m2.fontSize, m2.w]));

  current = 'real size: ';
  const sizeField = p => p.inputValue('#dt-ctx .dt-tb__size input');
  const sizeButton = async (p, name) => { await p.click(`#dt-ctx .dt-tb__size button[aria-label="Schrift ${name}"]`); await idle(p); await raf2(p); };
  /** The size a text is drawn in (pt) from the drawing itself, its box and the box of its letters on the page (150 x 100 mm, safe margin 4 mm). */
  const seenAs = (p, id) => p.evaluate(i => {
    const D = window.DtDesigner; const e = D.app.element(i); const t = document.querySelector(`#dt-page [data-el-id="${i}"] text`);
    const b = D.boxOfPoints(D.worldCorners(e, D.app.locate(i, false).chain)); const ink = D.canvas.clientRectOf(i); const r = t.getBoundingClientRect(); const k = D.app.scale();
    return { pt: Math.round(Number(t.getAttribute('font-size')) / 25.4 * 72 * 100) / 100, lines: t.querySelectorAll('tspan').length, x: b.x, y: b.y, w: b.w, h: b.h, right: b.x + b.w, bottom: b.y + b.h, fit: e.fit, wrap: e.wrap, over: Math.max(0, ink.left - r.left, r.right - ink.right) / k };
  }, id);
  const asField = pt => String(Math.round(pt * 10) / 10).replace('.', ',');
  const inPage = v => v.x >= 3.98 && v.y >= 3.98 && v.right <= 146.02 && v.bottom <= 96.02;
  const shrunk = (await lay(fine, [{ kind: 'text', text: 'Alles Liebe für dich', x: 45, y: 20, w: 40, h: 10, fontSize: 40, minFontSize: 6, fit: 'shrink', wrap: false, align: 'center' }]))[0];
  await selectIds(fine, [shrunk]);
  const r0 = await seenAs(fine, shrunk);
  check('the size field shows the size a text that shrinks is seen in', r0.pt < 39 && await sizeField(fine) === asField(r0.pt), `${await sizeField(fine)} / ${r0.pt}`);
  const steps1 = await undoSize(fine);
  await sizeButton(fine, 'vergrößern');
  const r1 = await seenAs(fine, shrunk);
  check('"+" makes what is seen larger: the box grows on both sides of its middle, it still shrinks to fit', r1.pt > r0.pt && await sizeField(fine) === asField(r1.pt) && r1.w > r0.w && near(r1.x + r1.w / 2, r0.x + r0.w / 2, 0.02) && near(r1.y, r0.y, 0.01) && r1.fit === 'shrink' && r1.lines === 1 && r1.over < 1, JSON.stringify([r0, r1]));
  check('in one undo step', await undoSize(fine) === steps1 + 1);
  const cornerBadge = await pull(fine, 'se', 40, 12);
  check('the badge of a corner and the field agree', cornerBadge.replace(/\s?pt$/, '') === await sizeField(fine), `${cornerBadge} / ${await sizeField(fine)}`);
  await fine.keyboard.press('Control+z'); await idle(fine);
  for (let i = 0; i < 9; i++) { await sizeButton(fine, 'vergrößern'); }
  const r2 = await seenAs(fine, shrunk);
  check('where the width of the page ends the text wraps and the box grows downwards', r2.pt >= r1.pt * 2 && r2.lines >= 2 && r2.wrap && inPage(r2) && near(r2.y, r0.y, 0.01) && r2.h > r1.h * 2 && r2.over < 1, JSON.stringify(r2));
  await sizeButton(fine, 'verkleinern');
  check('"−" makes it smaller', (await seenAs(fine, shrunk)).pt < r2.pt);
  for (let i = 0; i < 11; i++) { await fine.keyboard.press('Control+z'); } await idle(fine);
  const steps2 = await undoSize(fine);
  await fine.click('#dt-ctx .dt-tb__size input');
  await fine.keyboard.press('Control+a'); await fine.keyboard.type('24'); await idle(fine); await raf2(fine);
  const r3 = await seenAs(fine, shrunk);
  check('a typed size is the size that is seen', r3.pt === 24 && r3.w > r0.w && await undoSize(fine) === steps2 + 1, JSON.stringify(r3));
  await fine.keyboard.type('0'); await fine.keyboard.press('Backspace'); await idle(fine);
  const r4 = await seenAs(fine, shrunk);
  check('a digit too many leaves no larger box behind', r4.pt === 24 && r4.w === r3.w && r4.h === r3.h && await undoSize(fine) === steps2 + 1, JSON.stringify(r4));
  await fine.keyboard.type('00'); await fine.keyboard.press('Enter'); await idle(fine); await raf2(fine);
  const r5 = await seenAs(fine, shrunk);
  check('a full page is the end: nothing leaves it, the field shows what is seen and a sentence says why', r5.pt > 24 && r5.pt < 300 && inPage(r5) && r5.over < 1 && await sizeField(fine) === asField(r5.pt) && /Die Seite ist voll/.test(await fine.evaluate(() => document.body.innerText)), JSON.stringify([r5, await sizeField(fine)]));
  const fullSteps = await undoSize(fine);
  await sizeButton(fine, 'vergrößern');
  check('and "+" leaves everything as it is, without an undo step', (await seenAs(fine, shrunk)).pt === r5.pt && await undoSize(fine) === fullSteps);
  await fine.keyboard.press('Control+z'); await idle(fine);
  await E.pressTool(fine, 'Textfeld');
  await fine.selectOption('select[aria-label="Passend machen"]', 'none'); await idle(fine);
  const kept0 = await seenAs(fine, shrunk);
  check('"Nicht verkleinern" keeps the size that is seen', kept0.fit === 'none' && kept0.pt === r0.pt && kept0.w === r0.w && kept0.lines === 1, JSON.stringify(kept0));
  await fine.keyboard.press('Escape');
  // typing longer words into such a box
  const headline = (await lay(fine, [{ kind: 'text', text: 'Nicht älter,', x: 40, y: 30, w: 70, h: 14, fontSize: 32, minFontSize: 10, fit: 'shrink', wrap: false, align: 'center', valign: 'middle' }]))[0];
  await selectIds(fine, [headline]);
  const h0 = await seenAs(fine, headline);
  const typingSize = p => p.evaluate(() => { const t = document.querySelector('.dt-textedit'); const r = t.getBoundingClientRect(); return { size: parseFloat(getComputedStyle(t).fontSize), w: r.width / window.DtDesigner.app.scale() }; });
  await fine.evaluate(id => window.DtDesigner.canvas.startTextEdit(id), headline);
  const t0 = await typingSize(fine);
  await fine.keyboard.press('Control+a'); await fine.keyboard.type('Herzlichen Glückwunsch, liebe Oma!'); await raf2(fine);
  const t1 = await typingSize(fine);
  await fine.keyboard.press('Control+Enter'); await idle(fine);
  const h1 = await seenAs(fine, headline);
  check('longer words keep their size, while they are typed and afterwards: the box grows', near(t1.size, t0.size, 0.05) && t1.w > t0.w + 20 && h1.pt === h0.pt && h1.lines === 2 && inPage(h1) && h1.over < 1 && h1.fit === 'shrink', JSON.stringify([t0, t1, h0, h1]));
  await fine.keyboard.press('Control+z'); await idle(fine);
  check('one undo step takes the words and the box back', (await nodeOf(fine, headline)).text === 'Nicht älter,' && (await seenAs(fine, headline)).w === h0.w);
  const column = (await lay(fine, [{ kind: 'text', text: 'Ein Absatz', x: 60, y: 70, w: 50, h: 20, fontSize: 16 }]))[0];
  await fine.evaluate(id => window.DtDesigner.canvas.startTextEdit(id), column);
  await typeInto(fine, 'Ein Absatz, der viel länger ist und mehr Platz braucht, als unter ihm noch frei ist, der also nach oben wächst');
  const c1 = await seenAs(fine, column);
  check('a column keeps its width and grows down to the margin, then upwards', c1.pt === 16 && c1.w === 50 && c1.y < 69 && inPage(c1) && c1.bottom > 95, JSON.stringify(c1));
  const upright = (await lay(fine, [{ kind: 'text', text: 'Senkrecht', x: 100, y: 45, w: 40, h: 10, fontSize: 18, fit: 'shrink', wrap: false, rotation: 90 }]))[0];
  await selectIds(fine, [upright]);
  for (let i = 0; i < 6; i++) { await sizeButton(fine, 'vergrößern'); }
  const u1 = await seenAs(fine, upright);
  check('a turned text grows in its own direction and stays on the page', u1.pt > 30 && inPage(u1) && u1.h > 40, JSON.stringify(u1));
  // a side handle changes the width, never the letters
  const side = (await lay(fine, [{ kind: 'text', text: 'Drei kurze Worte', x: 20, y: 20, w: 50, h: 10, fontSize: 40, minFontSize: 6, fit: 'shrink', wrap: false }]))[0];
  await selectIds(fine, [side]);
  const s2 = await seenAs(fine, side);
  await pull(fine, 'e', 150, 0);
  const s3 = await seenAs(fine, side);
  check('a wider box leaves the letters of a text that shrinks alone', s3.pt === s2.pt && s3.w > s2.w + 20 && s3.lines === 1 && s3.h === s2.h, JSON.stringify([s2, s3]));
  await pull(fine, 'e', -330, 0);
  const s4 = await seenAs(fine, side);
  check('a narrower one wraps them and grows downwards', s4.pt === s2.pt && s4.w < s2.w && s4.lines > 1 && s4.h > s2.h && near(s4.y, s2.y, 0.02), JSON.stringify(s4));
  await fine.keyboard.press('Control+z'); await fine.keyboard.press('Control+z'); await idle(fine);
  const s5 = await nodeOf(fine, side);
  check('two undos bring the box and its size back', s5.w === 50 && s5.fontSize === 40 && s5.wrap === false);

  current = 'styled words: ';
  const S0 = 'Hallo {{Name}} und danke';
  const styled = (await lay(fine, [{ kind: 'text', text: S0, x: 20, y: 20, w: 110, h: 12, fontSize: 18, color: '#112233', spans: [{ start: 6, end: 14, weight: 700, color: '#ff0000' }, { start: 19, end: 24, italic: true }] }]))[0];
  await selectIds(fine, [styled]);
  const spansOf = async id => (await nodeOf(fine, id)).spans;
  const inkOf = (p, id) => p.evaluate(i => Array.from(document.querySelectorAll(`#dt-page [data-el-id="${i}"] tspan tspan`)).map(t => [t.textContent, t.getAttribute('font-weight'), t.getAttribute('font-style'), t.getAttribute('fill')].join('/')).join(), id);
  await fine.evaluate(() => { const app = window.DtDesigner.app; app.edit(doc => { doc.fields.push({ key: 'Name', label: 'Name', type: 'text', sample: 'Anna', decimals: null, category: null, required: false }); }); }); await idle(fine);
  check('are drawn, a field takes the style of its place', await inkOf(fine, styled) === 'Anna/700//#ff0000,danke//italic/', await inkOf(fine, styled));
  check('their colours belong to the design', (await fine.evaluate(() => window.DtDesigner.documentColours(window.DtDesigner.app.doc))).includes('#ff0000'));
  await fine.evaluate(() => window.DtDesigner.app.updateField('Name', { key: 'Vorname' })); await idle(fine);
  check('stay on their words when a field gets another key', JSON.stringify([(await nodeOf(fine, styled)).text, await spansOf(styled)]) === JSON.stringify(['Hallo {{Vorname}} und danke', [{ start: 6, end: 17, weight: 700, color: '#ff0000' }, { start: 22, end: 27, italic: true }]]) && await inkOf(fine, styled) === 'Anna/700//#ff0000,danke//italic/', JSON.stringify(await spansOf(styled)));
  await fine.keyboard.press('Control+d'); await idle(fine);
  const twin = (await state(fine)).sel[0];
  check('a copy has them too', twin !== styled && JSON.stringify(await spansOf(twin)) === JSON.stringify(await spansOf(styled)));
  await fine.keyboard.press('Control+b'); await idle(fine);
  await fine.click('#dt-ctx button[aria-label="Fett"]'); await idle(fine);
  check('bold for the whole text takes the weight of its words, nothing else', (await spansOf(twin)).every(x => x.weight === undefined) && (await spansOf(twin)).some(x => x.color === '#ff0000') && (await spansOf(twin)).some(x => x.italic), JSON.stringify(await spansOf(twin)));
  await fine.evaluate(id => window.DtDesigner.app.setProps([id], { text: 'Neue Worte' }), twin); await idle(fine);
  check('new words without styles drop them, the property goes', !('spans' in await nodeOf(fine, twin)));
  await fine.evaluate(id => window.DtDesigner.canvas.startTextEdit(id, { selectAll: false }), styled);
  await fine.keyboard.type(' schön'); await fine.keyboard.press('Control+Enter'); await idle(fine);
  check('words that are typed behind a styled one take its style', JSON.stringify((await spansOf(styled))[1]) === JSON.stringify({ start: 22, end: 33, italic: true }), JSON.stringify(await spansOf(styled)));
  check('the rule for changed words', await fine.evaluate(() => {
    const r = window.DtDesigner.text.rebase; const s = [{ start: 4, end: 8, weight: 700 }]; const same = (a, b) => JSON.stringify(a.map(x => [x.start, x.end])) === JSON.stringify(b);
    //      0123456789ab
    const t = 'abcdEFGHijkl';
    return same(r(s, t, 'abcdEFxGHijkl'), [[4, 9]]) && same(r(s, t, 'abcdEFGHxijkl'), [[4, 9]]) && same(r(s, t, 'abcdxEFGHijkl'), [[5, 9]]) && same(r(s, t, 'abxcdEFGHijkl'), [[5, 9]]) && same(r(s, t, 'abcdEHijkl'), [[4, 6]]) && same(r(s, t, 'abcijkl'), []) &&
      same(r(s, t, 'abGHijkl'), [[2, 4]]) && same(r(s, t, 'abcdEFkl'), [[4, 6]]) && same(r(s, t, 'abcdXYijkl'), [[4, 6]]) && same(r([{ start: 0, end: 4, weight: 700 }], t, 'xabcdEFGHijkl'), [[0, 5]]) && same(r(s, t, 'abcdEFGHijklm'), [[4, 8]]);
  }));

  // the text field (designer.textfield.js): people see values, never braces; a style can belong to the marked words only
  current = 'text field: ';
  await fineContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const rest = async p => { await idle(p); await raf2(p); };
  /** A document of texts with fields of its own, in the place of whatever is open. */
  const texts = (p, list, fields) => p.evaluate(async o => {
    const D = window.DtDesigner; const app = D.app;
    app.select([]);
    app.edit(doc => { doc.fields = o.fields; }, { structure: true });
    app.preview = { listId: null, list: null, rows: [], index: 0 }; app.emit('preview');
    app.edit(doc => { doc.pages[app.pageIndex].elements = []; }, { structure: true });
    const ids = o.list.map(t => app.addElement('text', Object.assign({ fontFamily: 'Montserrat', fontSize: 18, fit: 'shrink', minFontSize: 6 }, t)));
    app.select([]); await D.canvas.whenIdle(); return ids;
  }, { list, fields: fields || [{ key: 'Name', label: 'Vorname', type: 'text', sample: 'Anna' }, { key: 'Preis', label: 'Preis', type: 'price', sample: '2.99', decimals: 2 }] });
  /** The open field (words, marked range, what is seen), the samples, the toolbar and the undo steps. */
  const typing = p => p.evaluate(() => {
    const D = window.DtDesigner; const app = D.app; const e = app.editing;
    const at = document.activeElement; const pressed = {};
    ['Fett', 'Kursiv', 'Unterstrichen', 'Durchgestrichen'].forEach(n => { const b = document.querySelector(`#dt-ctx [aria-label="${n}"]`); pressed[n] = b && b.getAttribute('aria-pressed'); });
    return {
      open: !!e, words: e ? e.field.words().text : null, spans: e ? JSON.stringify(e.field.words().spans || []) : null, range: e ? e.field.range() : null, seen: e ? e.el.innerText : null, chips: e ? e.el.querySelectorAll('.dt-textedit__field').length : 0,
      keys: !!at && at.classList.contains('dt-textedit'), marked: String(window.getSelection()), pressed, undo: app.undoStack.length, samples: Object.fromEntries(app.doc.fields.map(f => [f.key, f.sample])),
      drawn: Object.fromEntries(Array.from(document.querySelectorAll('#dt-page g[data-el-id]')).map(g => [g.getAttribute('data-el-id'), g.textContent])),
    };
  });
  const keysOf = async (p, ...list) => { for (const k of list) { await p.keyboard.press(k); } await rest(p); };
  const writeIn = async (p, words) => { await p.keyboard.type(words); await rest(p); };
  /** A double click into a text, `at` = the share of its width. */
  const openText = async (p, id, at) => { const r = await p.evaluate(i => { const b = window.DtDesigner.canvas.clientRectOf(i); return { left: b.left, top: b.top, width: b.width, height: b.height }; }, id); await p.mouse.dblclick(r.left + r.width * (at || 0.5), r.top + r.height / 2); await p.waitForSelector('.dt-textedit'); await rest(p); };
  const mark = (p, from, to) => p.evaluate(r => { window.DtDesigner.app.editing.field.select(r[0], r[1]); }, [from, to]);
  let f;

  const [withField, single, price, plainText] = await texts(fine, [
    { text: 'Einladung für {{Name}}', x: 10, y: 8, w: 90, h: 10, align: 'center' }, { text: '{{Name}}', x: 10, y: 24, w: 50, h: 10 },
    { text: '{{Preis}}', x: 80, y: 24, w: 40, h: 10, align: 'right' }, { text: 'Brot und Butter', x: 10, y: 56, w: 60, h: 20 },
  ]);
  const zero = (await typing(fine)).undo;

  // a text that is one field: its sample
  await openText(fine, single);
  f = await typing(fine);
  check('a text that is only a field shows its value, all of it marked, no braces and no chip', f.seen === 'Anna' && f.marked === 'Anna' && f.chips === 0, JSON.stringify(f));
  await writeIn(fine, 'Berta');
  f = await typing(fine);
  check('typing changes the sample, every text with the field follows at once', f.samples.Name === 'Berta' && f.drawn[withField] === 'Einladung für Berta' && (await nodeOf(fine, single)).text === '{{Name}}', JSON.stringify(f));
  await keysOf(fine, 'Escape');
  check('all of it is one undo step', (await typing(fine)).undo === zero + 1);
  await keysOf(fine, 'Control+z');
  f = await typing(fine);
  check('which brings the old sample back', f.samples.Name === 'Anna' && f.drawn[single] === 'Anna' && f.undo === zero, JSON.stringify(f));
  await openText(fine, single); await writeIn(fine, 'Anna'); await keysOf(fine, 'Escape');
  check('the same value typed again is no step', (await typing(fine)).undo === zero);
  await openText(fine, single); await keysOf(fine, 'Delete', 'Escape');
  f = await typing(fine);
  check('an empty value is not taken: the text and its value stay', f.samples.Name === 'Anna' && f.undo === zero && f.drawn[single] === 'Anna', JSON.stringify(f));
  await openText(fine, single); await keysOf(fine, 'End'); await writeIn(fine, ' Maria Luise'); await keysOf(fine, 'Control+z');
  f = await typing(fine);
  check('Ctrl+Z in the field takes the last word back and leaves it open', f.open && f.words.trim() === 'Anna Maria' && f.samples.Name === f.words, JSON.stringify(f));
  await keysOf(fine, 'Control+z', 'Control+z', 'Control+z', 'Escape');
  check('and at the end no step is left', (await typing(fine)).undo === zero && (await typing(fine)).samples.Name === 'Anna');
  await openText(fine, single); await writeIn(fine, 'Otto'); await fine.click('#dt-ctx [aria-label="Schrift vergrößern"]'); await rest(fine); await writeIn(fine, ' Max');
  const sizeNow = (await nodeOf(fine, single)).fontSize;
  await keysOf(fine, 'Control+z', 'Control+z', 'Control+z', 'Escape');
  f = await typing(fine);
  check('the same with a size in between', sizeNow > 18 && (await nodeOf(fine, single)).fontSize === 18 && f.samples.Name === 'Anna' && f.undo === zero, JSON.stringify([sizeNow, f]));
  await openText(fine, price);
  const shownPrice = (await typing(fine)).seen;
  await writeIn(fine, '3,49 €'); await keysOf(fine, 'Enter');
  f = await typing(fine);
  check('a price is typed as people see it, Enter ends it', shownPrice === '2,99' && !f.open && f.samples.Preis === '3,49 €' && f.drawn[price] === '3,49' && (await nodeOf(fine, price)).text === '{{Preis}}', JSON.stringify([shownPrice, f]));
  await keysOf(fine, 'Control+z');

  // a text with a field in it: a chip
  await openText(fine, withField, 0.3);
  f = await typing(fine);
  check('a longer text shows its field as a chip with the value and opens with a caret', f.seen === 'Einladung für Anna' && f.chips === 1 && f.range.from === f.range.to, JSON.stringify(f));
  const chip = await fine.$eval('.dt-textedit__field', c => ({ title: c.title, back: getComputedStyle(c).backgroundColor }));
  check('the chip is coloured and named', chip.title === 'Feld „Vorname“' && !/rgba\(0, 0, 0, 0\)/.test(chip.back), JSON.stringify(chip));
  await keysOf(fine, 'End', 'ArrowLeft');
  const caretWas = (await typing(fine)).range.from;
  await writeIn(fine, 'dich, ');
  await keysOf(fine, 'End'); await writeIn(fine, '!');
  f = await typing(fine);
  check('one arrow goes over the chip, words before and behind it leave it whole', caretWas === 14 && f.words === 'Einladung für dich, {{Name}}!' && f.seen === 'Einladung für dich, Anna!', JSON.stringify([caretWas, f]));
  await keysOf(fine, 'ArrowLeft', 'Backspace');
  const fieldGone = (await typing(fine)).words;
  await keysOf(fine, 'Control+z');
  check('Backspace takes the field out in one go, Ctrl+Z brings it back', fieldGone === 'Einladung für dich, !' && (await typing(fine)).words === 'Einladung für dich, {{Name}}!', fieldGone);
  const ime = await fineContext.newCDPSession(fine);
  await keysOf(fine, 'End');
  await ime.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
  await ime.send('Input.insertText', { text: '日本' }); await rest(fine);
  check('a composing keyboard writes behind it without breaking it', (await typing(fine)).words === 'Einladung für dich, {{Name}}!日本', (await typing(fine)).words);
  await keysOf(fine, 'Control+z', 'Escape');
  f = await typing(fine);
  check('closing makes one step, the drawing has the value', f.undo === zero + 1 && (await nodeOf(fine, withField)).text === 'Einladung für dich, {{Name}}!' && f.drawn[withField] === 'Einladung für dich, Anna!', JSON.stringify(f));
  await keysOf(fine, 'Control+z');
  check('nothing in the layers shows braces', await fine.evaluate(id => { const D = window.DtDesigner; return !/[{}]/.test(D.elementTitle(D.app.element(id))); }, withField));

  // the row of a data list
  await fine.evaluate(async () => { const app = window.DtDesigner.app; app.preview = { listId: 1, list: { id: 1, name: 'Gäste', columns: [{ key: 'Name', label: 'Vorname', type: 'text' }] }, rows: [{ id: 1, values: { Name: 'Rosalinde' } }], index: 0 }; app.emit('preview'); await window.DtDesigner.canvas.whenIdle(); });
  await openText(fine, single);
  f = await typing(fine);
  const fromRow = f.chips === 1 && f.seen === 'Rosalinde';
  await keysOf(fine, 'Home'); await writeIn(fine, 'Für '); await keysOf(fine, 'Escape');
  f = await typing(fine);
  check('a value from the row of a list is a chip: only the words around it change', fromRow && (await nodeOf(fine, single)).text === 'Für {{Name}}' && f.samples.Name === 'Anna' && f.drawn[single] === 'Für Rosalinde', JSON.stringify(f));
  await openText(fine, price);
  check('a field without a column keeps its sample', (await typing(fine)).chips === 0);
  await keysOf(fine, 'Escape', 'Control+z');
  await fine.evaluate(async () => { const app = window.DtDesigner.app; app.preview = { listId: null, list: null, rows: [], index: 0 }; app.emit('preview'); await window.DtDesigner.canvas.whenIdle(); });

  // the clipboard
  await fine.evaluate(() => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob(['eins\r\nzwei {{Name}}'], { type: 'text/plain' }), 'text/html': new Blob(['<b>eins</b><br>zwei'], { type: 'text/html' }) })]));
  await openText(fine, plainText); await keysOf(fine, 'End', 'Control+v');
  f = await typing(fine);
  check('paste takes the plain words', f.words === 'Brot und Buttereins\nzwei {{Name}}' && f.spans === '[]' && f.chips === 1, JSON.stringify(f));
  await keysOf(fine, 'Control+a', 'Control+x');
  const outside = await fine.evaluate(() => navigator.clipboard.readText());
  const cut = (await typing(fine)).words;
  await keysOf(fine, 'Control+v');
  check('cut words are plain words elsewhere and keep their field in here', outside.replace(/\r/g, '') === 'Brot und Buttereins\nzwei Anna' && cut === '' && (await typing(fine)).words === 'Brot und Buttereins\nzwei {{Name}}', JSON.stringify([outside, cut]));
  await keysOf(fine, 'Control+z', 'Control+z', 'Control+z', 'Escape');
  check('all of it taken back in the field leaves no step', (await typing(fine)).undo === zero && (await nodeOf(fine, plainText)).text === 'Brot und Butter');

  current = 'marked words: ';
  const tool = async name => { await E.pressTool(fine, name); await rest(fine); };
  await openText(fine, plainText); await keysOf(fine, 'Home', 'Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight');
  await tool('Fett');
  f = await typing(fine);
  check('Fett styles the marked words only, they stay marked and the field keeps the keys', f.spans === '[{"start":0,"end":4,"weight":700}]' && f.marked === 'Brot' && f.keys && f.pressed.Fett === 'true' && (await nodeOf(fine, plainText)).fontWeight === 400, JSON.stringify(f));
  check('the field shows it', await fine.evaluate(() => { const s = Array.from(document.querySelectorAll('.dt-textedit span')).find(x => x.textContent === 'Brot'); return !!s && getComputedStyle(s).fontWeight === '700'; }));
  await keysOf(fine, 'Shift+ArrowRight', 'Shift+ArrowRight');
  check('a range of both says so', (await typing(fine)).pressed.Fett === 'mixed');
  await keysOf(fine, 'Control+i', 'Control+u'); await tool('Durchgestrichen');
  f = await typing(fine);
  check('Ctrl+I, Ctrl+U and the button for strike act on the range as well', /"start":0,"end":4,"weight":700,"italic":true,"underline":true,"strike":true/.test(f.spans) && f.pressed.Kursiv === 'true' && f.pressed.Unterstrichen === 'true' && f.pressed.Durchgestrichen === 'true', JSON.stringify(f));
  await keysOf(fine, 'Control+z', 'Control+z', 'Control+z');
  check('Ctrl+Z takes one style after the other', (await typing(fine)).spans === '[{"start":0,"end":4,"weight":700}]', (await typing(fine)).spans);
  await mark(fine, 9, 15); await tool('Textfarbe');
  await fine.click('.dt-popover input[type=text]'); await fine.waitForTimeout(80);
  f = await typing(fine);
  check('the colour panel leaves the field open and the words marked, also when it has the keys', f.open && !f.keys && f.range.from === 9 && f.range.to === 15 && await fine.evaluate(() => !window.CSS || !CSS.highlights || Array.from(CSS.highlights.get('dt-marked') || []).map(String).join() === 'Butter'), JSON.stringify(f));
  await fine.fill('.dt-popover input[type=text]', '#1a7f37'); await rest(fine);
  f = await typing(fine);
  check('a typed colour colours them', /\{"start":9,"end":15,"color":"#1a7f37"\}/.test(f.spans) && (await nodeOf(fine, plainText)).color === '#000000', f.spans);
  await shot(fine, 'designer-1440-marked-words.png');
  await fine.keyboard.press('Escape'); await fine.waitForTimeout(80);
  f = await typing(fine);
  check('the field gets the keys back when the panel closes', f.open && f.keys && f.marked === 'Butter', JSON.stringify(f));
  await keysOf(fine, 'ArrowRight'); await writeIn(fine, 'brot'); await keysOf(fine, 'Backspace');
  check('typing behind the words extends their style, deleting shrinks it', /\{"start":9,"end":18,"color":"#1a7f37"\}/.test((await typing(fine)).spans), (await typing(fine)).spans);
  await keysOf(fine, 'Escape');
  f = await typing(fine);
  check('all of it is one undo step, drawn in its styles', f.undo === zero + 1 && await inkOf(fine, plainText) === 'Brot/700//,Butterbro///#1a7f37', JSON.stringify([f.undo - zero, await inkOf(fine, plainText)]));
  await selectIds(fine, [plainText]);
  check('the toolbar of the closed text shows a mixed state', (await typing(fine)).pressed.Fett === 'mixed');
  await keysOf(fine, 'Control+b');
  const whole = await nodeOf(fine, plainText);
  check('without a range bold means the whole text and takes the weight of the words', whole.fontWeight === 700 && whole.spans.length === 1 && whole.spans[0].color === '#1a7f37', JSON.stringify(whole.spans));
  await keysOf(fine, 'Control+z', 'Control+z');
  // the steps of the toolbar and the words, in their order
  await openText(fine, plainText); await keysOf(fine, 'End'); await writeIn(fine, ' AB'); await tool('Schrift vergrößern'); await writeIn(fine, ' CD');
  const larger = (await nodeOf(fine, plainText)).fontSize;
  await keysOf(fine, 'Control+z'); const u0 = [(await typing(fine)).words, (await nodeOf(fine, plainText)).fontSize];
  await keysOf(fine, 'Control+z'); const u2 = [(await typing(fine)).words, (await nodeOf(fine, plainText)).fontSize];
  await keysOf(fine, 'Control+z'); const u3 = (await typing(fine)).words;
  check('Ctrl+Z goes back through words and sizes in their order', larger > 18 && u0[0].trim() === 'Brot und Butter AB' && u0[1] === larger && u2[0].trim() === 'Brot und Butter AB' && u2[1] === 18 && u3.trim() === 'Brot und Butter', JSON.stringify([larger, u0, u2, u3]));
  await keysOf(fine, 'Escape');
  // a double click marks a word, a drag over a field takes the whole field
  const placeOf = word => fine.evaluate(w => { const walk = document.createTreeWalker(document.querySelector('.dt-textedit'), 4); let t; while ((t = walk.nextNode())) { const i = t.data.indexOf(w); if (i >= 0) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + w.length); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y + b.height / 2, w: b.width }; } } return null; }, word);
  await openText(fine, withField, 0.3);
  const a1 = await placeOf('für'); const a2 = await placeOf('Anna');
  await fine.mouse.dblclick(a1.x + a1.w / 2, a1.y); await rest(fine);
  const oneWord = (await typing(fine)).marked.trim();
  await keysOf(fine, 'Home');       // a press on marked words would mean dragging them
  await fine.mouse.move(a1.x + 1, a1.y); await fine.mouse.down(); await fine.mouse.move(a2.x + a2.w * 0.4, a2.y, { steps: 6 }); await fine.mouse.up(); await rest(fine);
  f = await typing(fine);
  check('a double click marks a word, dragging into a field takes all of it', oneWord === 'für' && f.marked === 'für Anna' && f.range.to === 22, JSON.stringify([oneWord, f]));
  await tool('Fett'); await keysOf(fine, 'Escape');
  check('a style can lie on a field', /Anna\/700/.test(await inkOf(fine, withField)), await inkOf(fine, withField));
  await keysOf(fine, 'Control+z');
  check('everything is undone at the end', (await typing(fine)).undo === zero);

  // the text field under a finger. The keyboard of a fieldPhone cannot be opened here: a stand-in for visualViewport says how much of the screen it covers.
  current = 'text field on a phone: ';
  const fieldPhoneContext = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await fieldPhoneContext.addInitScript(() => {
    const view = new EventTarget(); let covered = 0;
    Object.defineProperties(view, { height: { get: () => window.innerHeight - covered }, width: { get: () => window.innerWidth }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 } });
    Object.defineProperty(window, 'visualViewport', { get: () => view });
    window.__keyboard = n => { covered = n; view.dispatchEvent(new Event('resize')); };
  });
  const fieldPhone = await fieldPhoneContext.newPage();
  watch(fieldPhone, 'phone text field');
  await login(fieldPhone, accounts.designer);
  await openDesigner(fieldPhone, base, (await createDesign(fieldPhone, postJson, { preset: 'label-150x100' })).id);
  const [words] = await texts(fieldPhone, [{ text: 'Ein kleines Wort', x: 10, y: 40, w: 120, h: 10 }]);
  const fieldSpot = await fieldPhone.evaluate(i => { const b = window.DtDesigner.canvas.clientRectOf(i); return { x: b.left + 40, y: b.top + b.height / 2 }; }, words);
  await fieldPhone.touchscreen.tap(fieldSpot.x, fieldSpot.y); await fieldPhone.touchscreen.tap(fieldSpot.x, fieldSpot.y); await fieldPhone.waitForSelector('.dt-textedit'); await rest(fieldPhone);
  check('a double tap opens it with the keys, inside the tap', (await typing(fieldPhone)).keys);
  const barAt = () => fieldPhone.$eval('#dt-ctx', b => { const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, lifted: b.classList.contains('is-lifted') }; });
  await fieldPhone.evaluate(() => window.__keyboard(330)); await raf2(fieldPhone);
  let lift = await barAt();
  check('the toolbar stands on the keyboard', near(lift.bottom, 844 - 330, 1.5), JSON.stringify(lift));
  await mark(fieldPhone, 4, 11); await rest(fieldPhone);
  const press = async handle => { await handle.scrollIntoViewIfNeeded(); const b = await handle.boundingBox(); await fieldPhone.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await rest(fieldPhone); };
  await press(await fieldPhone.$('#dt-ctx [aria-label="Kursiv"]'));
  f = await typing(fieldPhone);
  check('a tap on a button styles the marked words and leaves them marked, with the keys', f.spans === '[{"start":4,"end":11,"italic":true}]' && f.marked === 'kleines' && f.keys, JSON.stringify(f));
  await shot(fieldPhone, 'designer-390-text-field.png');
  // "Mehr" while the keyboard is up: the sheet stands above the keyboard, the words stay marked
  await press(await fieldPhone.$('#dt-ctx .dt-ctx__more'));
  await fieldPhone.$eval('#dt-more', m => Promise.all(m.getAnimations().map(a => a.finished)));
  const sheetAt = await fieldPhone.$eval('#dt-more', m => { const r = m.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
  check('"Mehr" stands above the keyboard and inside the screen', sheetAt.top >= 0 && sheetAt.bottom <= 844 - 330 + 1.5 && sheetAt.left >= 0 && sheetAt.right <= 390, JSON.stringify(sheetAt));
  await shot(fieldPhone, 'designer-390-text-field-more.png');
  await press(await fieldPhone.$('#dt-more [aria-label="Unterstrichen"]'));
  f = await typing(fieldPhone);
  check('a button in "Mehr" styles the marked words too', f.open && f.spans === '[{"start":4,"end":11,"italic":true,"underline":true}]' && f.marked === 'kleines', JSON.stringify(f));
  await press(await fieldPhone.$('#dt-more [aria-label="Unterstrichen"]'));
  const inField = await fieldPhone.$eval('.dt-textedit', x => { const r = x.getBoundingClientRect(); return { x: r.right - 20, y: r.top + r.height / 2 }; });
  await fieldPhone.touchscreen.tap(inField.x, inField.y); await rest(fieldPhone);
  check('a tap into the field closes "Mehr" and nothing else', (await typing(fieldPhone)).open && !(await fieldPhone.isVisible('#dt-more')));
  await mark(fieldPhone, 4, 11); await rest(fieldPhone);
  await press(await fieldPhone.$('#dt-ctx [aria-label="Textfarbe"]')); await fieldPhone.evaluate(() => window.__keyboard(0)); await fieldPhone.waitForTimeout(150);
  f = await typing(fieldPhone); lift = await barAt();
  check('the colour sheet sends the keyboard away, the field stays open with its range', f.open && !f.keys && f.range.from === 4 && f.range.to === 11 && !lift.lifted, JSON.stringify([f, lift]));
  await press(await fieldPhone.$('.dt-popover .dt-swatch[title="#2f86f6"]'));
  check('a swatch colours the words', /"color":"#2f86f6"/.test((await typing(fieldPhone)).spans), (await typing(fieldPhone)).spans);
  await fieldPhone.touchscreen.tap(195, 150); await rest(fieldPhone); await fieldPhone.waitForTimeout(80);
  f = await typing(fieldPhone);
  check('a tap beside closes the sheet and the field, the styles are drawn', !f.open && !(await fieldPhone.$('.dt-popover')) && /kleines\/\/italic\/#2f86f6/.test(await inkOf(fieldPhone, words)), JSON.stringify([f.open, await inkOf(fieldPhone, words)]));
  await fieldPhoneContext.close();

  // a text that grows in a turned group: what nobody touched stays where it is seen
  current = 'turned group: ';
  const turned = await lay(fine, [{ kind: 'text', text: 'Kurz', x: 40, y: 40, w: 30, h: 10, fontSize: 20 }, { kind: 'rect', x: 80, y: 60, w: 20, h: 10 }]);
  await selectIds(fine, turned);
  await fine.evaluate(() => { const a = window.DtDesigner.app; a.group(); a.setProps([a.sel[0]], { rotation: 30 }); });
  const cornerOf = id => fine.evaluate(i => { const D = window.DtDesigner, r = D.app.locate(i, false); return D.app.locate(i, false) && D.worldCorners(r.el, r.chain)[0]; }, id);
  const still0 = await cornerOf(turned[1]);
  const text0 = await nodeOf(fine, turned[0]);
  await fine.evaluate(i => { const D = window.DtDesigner; D.text.setSize([i], 60); }, turned[0]); await idle(fine);
  const still1 = await cornerOf(turned[1]);
  check('its neighbour does not move when it grows', (await nodeOf(fine, turned[0])).w > text0.w + 5 && near(still0.x, still1.x, 0.01) && near(still0.y, still1.y, 0.01), JSON.stringify([still0, still1, text0.w]));

  current = 'small frames: ';
  const tiny = await lay(fine, [{ kind: 'icon', x: 30, y: 30, w: 3, h: 3 }, { kind: 'text', text: 'klein', x: 60, y: 30, w: 30, h: 3.5, fontSize: 8 }, { kind: 'rect', x: 40, y: 60, w: 40, h: 25 }, { kind: 'rect', x: 50, y: 87, w: 20, h: 8 }]);
  /** What a press on these places of an element (parts of its box) would catch: the names of the handles, empty = the element itself. */
  const caught = (p, id) => p.evaluate(i => { const r = window.DtDesigner.canvas.clientRectOf(i); return [[.5, .5], [.2, .5], [.8, .5], [.5, .2], [.5, .8]].map(a => { const h = document.elementFromPoint(r.left + r.width * a[0], r.top + r.height * a[1]); return h && h.closest('[data-handle]') ? h.closest('[data-handle]').getAttribute('data-handle') : ''; }).join(''); }, id);
  await selectIds(fine, [tiny[0]]);
  check('a very small icon has two corners and nothing over it', await names(fine) === 'nw,rot,se' && await caught(fine, tiny[0]) === '', await names(fine) + ' / ' + await caught(fine, tiny[0]));
  await selectIds(fine, [tiny[1]]);
  check('a thin line of text has nothing over it', await caught(fine, tiny[1]) === '', await names(fine) + ' / ' + await caught(fine, tiny[1]));
  await selectIds(fine, [tiny[2]]);
  const turn = await handleCentre(fine, 'rot'); const below = await geometry(fine, tiny[3]); const own = await geometry(fine, tiny[2]);
  check('the rotate handle goes to the other side when a neighbour lies below', turn.y < own.rect.top && !(turn.y > below.rect.top), JSON.stringify(turn));
  check('a frame has a white line around it', await fine.evaluate(() => { const h = document.querySelector('.dt-ov-sel polygon.dt-ov-halo'); return !!h && getComputedStyle(h).stroke === 'rgb(255, 255, 255)' && !!document.querySelector('.dt-ov-sel polygon.dt-ov-outline'); }));

  current = 'locked: ';
  const lockedIds = await lay(fine, [
    { kind: 'image', x: 0, y: 0, w: 150, h: 100, source: { asset: 'deko-muster-konfettipunkte-bunt' }, fit: 'cover' }, { kind: 'image', x: 10, y: 10, w: 40, h: 40, source: { asset: 'flag-fr' }, fit: 'cover' },
    { kind: 'text', text: 'Frei', x: 60, y: 10, w: 40, h: 12, fontSize: 24 }, { kind: 'rect', x: 60, y: 60, w: 30, h: 30 }]);
  const [ground, picture, free, shut] = lockedIds;
  await fine.evaluate(async ids => { const D = window.DtDesigner; D.app.setProps(ids, { locked: true }); D.app.select([]); await D.canvas.whenIdle(); }, [ground, picture, shut]);
  const only = async () => (await state(fine)).sel.join();
  const spot = (id, fx, fy) => fine.evaluate(([i, x, y]) => { const r = window.DtDesigner.canvas.clientRectOf(i); return { x: r.left + r.width * x, y: r.top + r.height * y }; }, [id, fx, fy]);
  const at = await spot(picture, .5, .5);
  await fine.mouse.move(at.x - 3, at.y); await fine.mouse.move(at.x, at.y); await raf2(fine);
  check('hovering shows its dashed frame', (await fine.$$('.dt-ov-hover polygon.is-locked')).length === 1);
  await fine.mouse.click(at.x, at.y); await raf2(fine);
  check('a click selects it: a dashed frame with a lock, no handles', await only() === picture && await names(fine) === 'lock' && (await fine.$$('.dt-ov-sel polygon.dt-ov-outline.is-locked')).length === 1, await names(fine));
  const steps0 = await undoSize(fine);
  await drag(fine, at, { x: at.x + 120, y: at.y + 60 });
  check('a drag does not move it', (await nodeOf(fine, picture)).x === 10 && await undoSize(fine) === steps0);
  await fine.keyboard.press('Escape');
  const middle = await spot(free, .2, .5);
  await fine.mouse.click(middle.x, middle.y); await raf2(fine);
  check('what is free wins over the locked ground', await only() === free);
  await fine.keyboard.press('Escape');
  const empty = await spot(ground, .5, .52);
  await fine.mouse.click(empty.x, empty.y); await raf2(fine);
  check('a click where nothing else lies selects the ground', await only() === ground);
  await fine.keyboard.press('Escape');
  const top = await geometry(fine, free);
  let marqueeSeen = 0;
  await drag(fine, empty, { x: top.rect.left - 8, y: top.rect.top - 8 }, { beforeUp: async () => { marqueeSeen = (await fine.$$('.dt-ov-marquee')).length; } });
  check('a drag from the ground draws the marquee and takes the free ones', marqueeSeen === 1 && await only() === free && (await nodeOf(fine, ground)).x === 0, await only());
  await fine.keyboard.press('Control+a');
  check('Strg+A leaves the locked ones out', await only() === free, await only());
  const kept = await fine.evaluate(async ([x, y]) => { const D = window.DtDesigner; const n = D.app.elements().length; await D.canvas.dropAsset(D.app.assetByKey('flag-de'), x, y); await D.canvas.whenIdle(); return D.app.elements().length === n; }, [at.x, at.y]);
  check('a picture dropped onto a locked picture replaces it, it stays locked', kept && (await nodeOf(fine, picture)).source.asset === 'flag-de' && (await nodeOf(fine, picture)).locked === true);
  await selectIds(fine, [picture]);
  check('its button "Bild ersetzen" works, the others wait', await fine.isEnabled('#dt-ctx button[aria-label="Bild ersetzen"]') && await fine.isDisabled('#dt-ctx button[aria-label="Zuschneiden"]'));
  await fine.keyboard.press('Escape');
  await fine.mouse.click(at.x, at.y, { button: 'right' });
  await fine.waitForSelector('.dt-menu');
  check('the context menu opens for it and begins with Entsperren', (await fine.textContent('.dt-menu .dt-menu__label')) === 'Entsperren' && await only() === picture);
  await fine.keyboard.press('Escape');
  await selectIds(fine, [shut]);
  const key = await handleCentre(fine, 'lock');
  await fine.mouse.click(key.x, key.y); await idle(fine); await raf2(fine);
  check('a click on the lock unlocks it, it stays selected with its handles', (await nodeOf(fine, shut)).locked === false && await only() === shut && (await names(fine)).includes('se'));

  current = 'snapping: ';
  const rim = await lay(fine, [{ kind: 'ellipse', x: -30, y: -30, w: 73, h: 73, fill: '#ff0000' }, { kind: 'rect', x: 100, y: 57, w: 30, h: 30, opacity: 0.2, fill: '#00ff00' }, { kind: 'text', text: 'Wort', x: 20, y: 70, w: 100, h: 12, fontSize: 24 }, { kind: 'rect', x: 60, y: 20, w: 20, h: 10 }]);
  /** Moves an element by mm (snapping on) and returns it with the guide lines of the last moment (page units). */
  const shove = async (id, dx, dy) => { await selectIds(fine, [id]); const sg = await geometry(fine, id); let seen = []; const from = { x: sg.cx, y: sg.cy }; await drag(fine, from, { x: from.x + dx * sg.k, y: from.y + dy * sg.k }, { beforeUp: async () => { await raf2(fine); seen = await fine.evaluate(() => { const k = window.DtDesigner.app.scale(); return Array.from(document.querySelectorAll('.dt-ov-guide')).map(l => ['x1', 'y1', 'x2', 'y2'].map(a => Number(l.getAttribute(a)) / k)); }); } }); return { e: await nodeOf(fine, id), seen }; };
  await fine.evaluate(() => { window.DtDesigner.app.snapping = true; });
  let shoved = await shove(rim[3], 39.6, 0);
  check('nothing snaps to an almost transparent shape', near(shoved.e.x, 99.6, 0.25) && !shoved.seen.some(l => near(l[0], 100, 0.01) && near(l[2], 100, 0.01)), JSON.stringify([shoved.e.x, shoved.seen]));
  await fine.keyboard.press('Control+z'); await idle(fine);
  shoved = await shove(rim[3], -16.6, 0);
  check('but to the edge of a visible one, and the line ends at the page', near(shoved.e.x, 43, 0.01) && shoved.seen.length > 0 && shoved.seen.every(l => l[0] >= -0.01 && l[1] >= -0.01 && l[2] <= 150.01 && l[3] <= 100.01), JSON.stringify([shoved.e.x, shoved.seen]));
  const wordBox = await fine.evaluate(id => { const b = document.querySelector(`#dt-page [data-el-id="${id}"] text`).getBBox(); return { x: b.x, w: b.width }; }, rim[2]);
  shoved = await shove(rim[2], 75 - (wordBox.x + wordBox.w / 2) + 0.5, 0);
  check('a text snaps with the middle of its words, not of its box', near(shoved.e.x - 20 + wordBox.x + wordBox.w / 2, 75, 0.3) && shoved.seen.some(l => near(l[0], 75, 0.01)), JSON.stringify([shoved.e.x, wordBox, shoved.seen]));

  current = 'touch: ';
  const handContext = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const hand = await handContext.newPage();
  watch(hand, 'hand');
  await login(hand, accounts.designer);
  await openDesigner(hand, base, (await createDesign(hand, postJson, { preset: 'custom', width: 150, height: 100, unit: 'mm' })).id);
  const fingers = await handContext.newCDPSession(hand);
  const thin = await lay(hand, [{ kind: 'text', text: 'eine dünne Zeile', x: 30, y: 20, w: 80, h: 5, fontSize: 9 }, { kind: 'icon', x: 60, y: 45, w: 6, h: 6 }, { kind: 'rect', x: 20, y: 70, w: 60, h: 20 }]);
  await hand.evaluate(() => { window.DtDesigner.app.snapping = false; });
  for (const [i, what] of [[0, 'a thin line of text'], [1, 'a small icon']]) {
    await selectIds(hand, [thin[i]]);
    const h0 = await nodeOf(hand, thin[i]); const hg = await geometry(hand, thin[i]);
    const over = await caught(hand, thin[i]);
    await touchDrag(fingers, { x: hg.cx, y: hg.cy }, { x: hg.cx + 40, y: hg.cy + 20 });
    await idle(hand);
    const h1 = await nodeOf(hand, thin[i]);
    check(what + ' is moved by the finger, no handle lies over it', over === '' && near(h1.x - h0.x, 40 / hg.k, 2) && h1.w === h0.w && h1.h === h0.h && (h1.rotation || 0) === (h0.rotation || 0), JSON.stringify([over, h1.x - h0.x, 40 / hg.k]));
  }
  await hand.evaluate(async id => { const D = window.DtDesigner; D.app.setProps([id], { locked: true }); D.app.select([]); await D.canvas.whenIdle(); }, thin[2]);
  const hb = await geometry(hand, thin[2]);
  await hand.touchscreen.tap(hb.cx, hb.cy); await idle(hand); await raf2(hand);
  check('a tap selects a locked element', (await state(hand)).sel.join() === thin[2]);
  const lockAt = await handleCentre(hand, 'lock');
  check('its lock is as large as a finger', await hand.$eval('[data-handle="lock"]', h => h.getBoundingClientRect().width >= 44));
  await shot(hand, 'designer-390-locked.png');
  await hand.touchscreen.tap(lockAt.x, lockAt.y); await idle(hand);
  check('and a tap on the lock unlocks it', (await nodeOf(hand, thin[2])).locked === false);
  await handContext.close();

  current = 'empty text: ';
  await fine.evaluate(() => { window.DtDesigner.app.snapping = true; });
  await lay(fine, []);
  const steps = () => fine.evaluate(() => ({ undo: window.DtDesigner.app.undoStack.length, redo: window.DtDesigner.app.redoStack.length, n: window.DtDesigner.app.elements().length }));
  const stepsBefore = await steps();
  await openPanel(fine, 'text');
  await fine.click('.dt-textadd__btn[data-add="body"]');
  await typeInto(fine, ' ');
  const stepsAfter = await steps();
  check('a new text that is left empty goes again and leaves no undo step', stepsAfter.n === stepsBefore.n && stepsAfter.undo === stepsBefore.undo && stepsAfter.redo === 0, JSON.stringify({ stepsBefore, stepsAfter }));
  const emptied = (await lay(fine, [{ kind: 'text', text: 'war da', x: 40, y: 20, w: 40, h: 10 }]))[0];
  await fine.evaluate(id => { const D = window.DtDesigner; D.app.setProps([id], { x: 41 }, { merge: false }); D.canvas.startTextEdit(id); }, emptied);
  await fine.keyboard.press('Control+a');
  await fine.keyboard.press('Delete');
  await fine.keyboard.press('Escape');
  await idle(fine);
  const leftOver = (await steps()).n;
  await fine.keyboard.press('Control+z');
  await idle(fine);
  check('a text that was emptied goes, one undo brings it back with its words', leftOver === 0 && (await nodeOf(fine, emptied) || {}).text === 'war da');
  const holder = await fine.evaluate(async () => { const D = window.DtDesigner; const id = D.app.addElement('placeholder'); await D.canvas.whenIdle(); D.canvas.startTextEdit(id); return id; });
  await fine.keyboard.press('Control+a');
  await fine.keyboard.press('Delete');
  await fine.keyboard.press('Escape');
  await idle(fine);
  check('a text with a field stays, with its field', /^\{\{\w+\}\}$/.test((await nodeOf(fine, holder) || {}).text || ''));

  current = 'typing: ';
  await lay(fine, []);
  await fine.click('.dt-textadd__btn[data-add="heading"]');
  await fine.waitForSelector('.dt-textedit');
  await fine.keyboard.type('Unser ');
  await fine.waitForTimeout(2200);          // longer than the autosave waits after the change (the new element)
  await fine.keyboard.type('Tolles Fest');  // T would add a text when the field had been closed
  check('a pause while typing does not end the text field (the autosave waits)', await fine.isVisible('.dt-textedit'));
  await fine.keyboard.press('Escape');
  await waitState(fine, 'saved', 12000);
  check('and it stays one text, which is saved afterwards', (await state(fine)).elements.map(e => e.text).join('|') === 'Unser Tolles Fest', (await state(fine)).elements.map(e => e.text || e.type).join('|'));
  // a field of the toolbar that is being used must not hold the autosave up (the text field stays open meanwhile)
  await fine.evaluate(id => window.DtDesigner.canvas.startTextEdit(id, { selectAll: false }), (await state(fine)).elements[0].id);
  await fine.keyboard.type('!');
  await fine.click('#dt-ctx input[aria-label="Schriftgröße"]');
  await fine.keyboard.press('Control+a');
  await fine.keyboard.type('20');       // no Enter: that gives the keys back to the words
  await fine.waitForFunction(() => window.DtDesigner.app.elements()[0].fontSize === 20 && window.DtDesigner.app.saveState === 'saved', null, { timeout: 12000 });
  check('a text field that was left for the toolbar does not stop the autosave', (await state(fine)).elements.map(e => e.text).join('|') === 'Unser Tolles Fest!', (await state(fine)).elements.map(e => e.text || e.type).join('|'));
  // the button "Rückgängig" while a new text is still empty takes back only that text
  await lay(fine, [{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }]);
  await fine.click('.dt-textadd__btn[data-add="body"]');
  await fine.waitForSelector('.dt-textedit');
  await fine.keyboard.press('Control+a');
  await fine.keyboard.press('Delete');
  await fine.click('#dt-undo');
  await idle(fine);
  check('undo while a new text is empty takes back that text and not the step before it', (await state(fine)).elements.map(e => e.type).join() === 'shape', (await state(fine)).elements.map(e => e.type).join());
  // an emptied text with a field gets its words back: that is the undo, the step before it stays
  await lay(fine, []);
  const [box, priced] = await lay(fine, [{ kind: 'rect', x: 10, y: 10, w: 20, h: 20 }, { kind: 'text', text: 'Preis {{Preis}}', x: 40, y: 40, w: 60, h: 12 }]);
  await fine.evaluate(ids => { const D = window.DtDesigner; D.app.setProps([ids[0]], { x: 50 }, { merge: false }); D.canvas.startTextEdit(ids[1]); }, [box, priced]);
  await fine.keyboard.press('Control+a');
  await fine.keyboard.press('Delete');
  await fine.click('#dt-undo');
  await idle(fine);
  check('undo over an emptied text with a field brings back its words only', (await nodeOf(fine, priced)).text === 'Preis {{Preis}}' && (await nodeOf(fine, box)).x === 50, JSON.stringify([(await nodeOf(fine, priced)).text, (await nodeOf(fine, box)).x]));
  // Ctrl+S takes the words along and leaves the field open
  const rose = (await lay(fine, [{ kind: 'text', text: 'alt', x: 20, y: 20, w: 100, h: 12 }]))[0];
  await fine.evaluate(id => window.DtDesigner.canvas.startTextEdit(id), rose);
  await fine.keyboard.type('Rosen');
  await fine.keyboard.press('Control+s');
  await waitState(fine, 'saved', 12000);
  const stored = async () => (await fine.evaluate(async () => (await (await fetch('/api/designs/' + location.pathname.match(/\d+/)[0])).json()).document.pages[0].elements.map(e => e.text || e.type).join('|')));
  const byHand = await stored();
  await fine.keyboard.type(' und Tulpen');
  check('Ctrl+S while typing saves the words and the typing goes on', byHand === 'Rosen' && await fine.isVisible('.dt-textedit') && (await state(fine)).elements.length === 1, byHand);
  // leaving the page from within the field: the words go along (the document itself was saved already)
  const design = new URL(fine.url()).pathname.match(/\d+/)[0];
  await fine.goto(base + '/Designs');
  await fine.waitForTimeout(800);
  const left = await fine.evaluate(async id => (await (await fetch('/api/designs/' + id)).json()).document.pages[0].elements.map(e => e.text || e.type).join('|'), design);
  check('words that are still in the text field are saved when the page is left', left === 'Rosen und Tulpen', left);
  await fineContext.close();

  // ---------------------------------------------------------------------------------------- what is typed is never lost
  {
    current = 'typed words: ';
    const keptContext = await newContext(browser, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await keptContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const kept = await keptContext.newPage();
    watch(kept, 'typed words');
    await login(kept, accounts.designer);
    await openDesigner(kept, base, (await createDesign(kept, postJson, { preset: 'label-150x100' })).id);
    const wordsOf = p => p.evaluate(() => window.DtDesigner.app.doc.pages.map(g => g.elements.map(e => e.text || e.type).join('|')));
    const typeInto = async (p, id, words) => { await openText(p, id); await p.keyboard.press('Control+a'); await p.keyboard.type(words); };
    let [line] = await texts(kept, [{ text: 'Alt', x: 20, y: 30, w: 80, h: 12 }]);
    // the toolbar had the keys, so the field does not lose them when a page is added
    await typeInto(kept, line, 'Neue Seite'); await pressTool(kept, 'Fett');
    await kept.click('.dt-addpage'); await rest(kept);
    check('adding a page keeps them', JSON.stringify(await wordsOf(kept)) === '["Neue Seite",""]' && !(await typing(kept)).open, JSON.stringify(await wordsOf(kept)));
    await kept.evaluate(() => window.DtDesigner.app.setPage(0)); await rest(kept);
    await typeInto(kept, line, 'Zweimal'); await pressTool(kept, 'Fett');
    await kept.evaluate(() => window.DtDesigner.app.duplicatePage(0)); await rest(kept);
    check('duplicating the page takes them along', JSON.stringify(await wordsOf(kept)) === '["Zweimal","Zweimal",""]', JSON.stringify(await wordsOf(kept)));
    await kept.evaluate(() => { const app = window.DtDesigner.app; app.setPage(0); }); await rest(kept);
    await typeInto(kept, line, 'Vor dem Löschen');
    await kept.evaluate(() => { const app = window.DtDesigner.app; app.deletePage(0); }); await rest(kept);
    await kept.evaluate(() => window.DtDesigner.app.undo()); await rest(kept);
    check('a deleted page comes back with them', (await wordsOf(kept))[0] === 'Vor dem Löschen', JSON.stringify(await wordsOf(kept)));
    await kept.evaluate(() => { const app = window.DtDesigner.app; app.setPage(0); }); await rest(kept);
    // out of the toolbar into another place
    await typeInto(kept, line, 'Zum Herunterladen'); await pressTool(kept, 'Kursiv');
    await kept.click('#dt-download');
    await kept.waitForSelector('.dt-downloaddlg'); await rest(kept);
    check('a download has them', (await wordsOf(kept))[0] === 'Zum Herunterladen' && !(await typing(kept)).open, JSON.stringify(await wordsOf(kept)));
    await kept.keyboard.press('Escape'); await kept.waitForSelector('.dt-downloaddlg', { state: 'detached' }).catch(() => {});
    await typeInto(kept, line, 'Größe');
    await kept.click('#dt-ctx input[aria-label="Schriftgröße"]'); await kept.keyboard.press('Control+a'); await kept.keyboard.type('20'); await kept.keyboard.press('Enter'); await rest(kept);
    f = await typing(kept);
    check('Enter in the size field gives the keys back to the words', f.open && f.keys, JSON.stringify(f));
    await kept.keyboard.press('End'); await kept.keyboard.press('Backspace'); await rest(kept);
    check('so the backspace takes a letter and not the text', (await typing(kept)).words === 'Größ' && (await state(kept)).elements.length === 1, JSON.stringify(await typing(kept)));
    await keysOf(kept, 'Escape');

    // a price as it is typed
    current = 'typed values: ';
    const money = [{ key: 'Preis', label: 'Preis', type: 'price', sample: '1234.5', decimals: 2 }, { key: 'Kilo', label: 'Kilo', type: 'number', sample: '0.125', decimals: 3 }, { key: 'Name', label: 'Vorname', type: 'text', sample: 'Anna' }];
    const [price2, kilo, chipText] = await texts(kept, [{ text: '{{Preis}}', x: 10, y: 10, w: 60, h: 12 }, { text: '{{Kilo}}', x: 10, y: 30, w: 60, h: 12 }, { text: 'Hallo {{Name}}!', x: 10, y: 50, w: 100, h: 12 }], money);
    await openText(kept, price2);
    f = await typing(kept);
    check('a price opens without the point that groups its digits', f.seen === '1234,50' && f.drawn[kilo] === '0,125', JSON.stringify(f));
    await keysOf(kept, 'End', 'Backspace', 'Backspace', 'Backspace'); await writeIn(kept, '5'); await keysOf(kept, 'Escape');
    f = await typing(kept);
    check('one digit more is ten times as much', f.drawn[price2] === '12.345,00', JSON.stringify(f));
    await openText(kept, kilo); await kept.keyboard.press('Control+a'); await writeIn(kept, '0.250'); await keysOf(kept, 'Escape');
    check('0.250 is a quarter', (await typing(kept)).drawn[kilo] === '0,250', JSON.stringify(await typing(kept)));
    await openText(kept, price2); await kept.keyboard.press('Control+a'); await writeIn(kept, '1.234'); await keysOf(kept, 'Escape');
    check('1.234 is more than a thousand', (await typing(kept)).drawn[price2] === '1.234,00', JSON.stringify(await typing(kept)));

    // a keyboard that composes, over a field that is marked
    current = 'composing: ';
    const keyboard = await keptContext.newCDPSession(kept);
    await openText(kept, chipText); await mark(kept, 6, 14);
    await keyboard.send('Input.imeSetComposition', { text: 'W', selectionStart: 1, selectionEnd: 1 });
    await keyboard.send('Input.imeSetComposition', { text: 'Welt', selectionStart: 4, selectionEnd: 4 });
    await keyboard.send('Input.insertText', { text: 'Welt' }); await rest(kept);
    check('a word composed over a marked field takes its place', (await typing(kept)).words === 'Hallo Welt!', JSON.stringify(await typing(kept)));
    await keysOf(kept, 'Escape', 'Control+z');

    // what nobody sees
    current = 'control characters: ';
    await openText(kept, chipText); await kept.keyboard.press('Control+a');
    await kept.evaluate(() => navigator.clipboard.writeText('eins\u000bzwei\u001b\ufffe')); await kept.keyboard.press('Control+v'); await rest(kept);
    check('a line break of PowerPoint is a line break, the rest is gone', (await typing(kept)).words === 'eins\nzwei', JSON.stringify((await typing(kept)).words));
    await keysOf(kept, 'Escape');
    const drawnOdd = await kept.evaluate(async id => {
      const D = window.DtDesigner; const app = D.app;
      app.edit(doc => { doc.pages[app.pageIndex].elements.find(e => e.id === id).text = 'drei\u000bvier\u0007'; });
      await D.canvas.whenIdle();
      const xml = await window.DtEngine.toStandaloneSvg(app.doc, app.computeValues(), { page: app.pageIndex });
      return { broken: !!new DOMParser().parseFromString(xml.replace(/<style[\s\S]*?<\/style>/g, ''), 'image/svg+xml').querySelector('parsererror'), lines: document.querySelector(`#dt-page g[data-el-id="${id}"]`).textContent };
    }, chipText).catch(e => ({ broken: String(e) }));
    check('a stored text with one is drawn and stays a picture that can be opened', drawnOdd.broken === false && drawnOdd.lines === 'dreivier', JSON.stringify(drawnOdd));

    // marking with the mouse
    current = 'double click in the field: ';
    const [greeting] = await texts(kept, [{ text: 'Liebe Anna wird acht', x: 10, y: 20, w: 120, h: 12, align: 'left' }]);
    await openText(kept, greeting, 0.1);
    await mark(kept, 6, 11);        // what Windows marks: the word and the space behind it
    await kept.evaluate(() => { const D = window.DtDesigner; D.app.editing.el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); }); await rest(kept);
    await writeIn(kept, 'Mia');
    check('the space behind the marked word stays', (await typing(kept)).words === 'Liebe Mia wird acht', JSON.stringify(await typing(kept)));
    await keysOf(kept, 'Escape');

    // several texts, a picture frame, an arc, a text in a group
    current = 'several texts: ';
    const [big, small] = await texts(kept, [{ text: 'Groß', x: 10, y: 10, w: 80, h: 20, fontSize: 36 }, { text: 'klein', x: 10, y: 50, w: 80, h: 10, fontSize: 12 }]);
    const sizesNow = () => kept.evaluate(ids => ids.map(i => window.DtDesigner.text.sizeOf(window.DtDesigner.app.element(i))), [big, small]);
    await selectIds(kept, [big, small]); await rest(kept);
    check('the size field says that they differ', await kept.$eval('#dt-ctx input[aria-label="Schriftgröße"]', i => i.value) === '36+', await kept.$eval('#dt-ctx input[aria-label="Schriftgröße"]', i => i.value));
    const stepsBefore = (await typing(kept)).undo;
    await pressTool(kept, 'Schrift vergrößern'); await rest(kept);
    const larger = await sizesNow();
    check('"+" makes each of them larger from its own size, one undo step', larger[0] > 36 && larger[1] > 12 && larger[1] < 20 && (await typing(kept)).undo === stepsBefore + 1, JSON.stringify(larger));
    const ink = await kept.evaluate(async () => {
      const D = window.DtDesigner; const app = D.app;
      app.edit(doc => { doc.pages[app.pageIndex].elements = []; doc.pages[app.pageIndex].background.color = '#101820'; }, { structure: true });
      const e = app.newElement('frame'); app.addNodes([e]); await D.canvas.whenIdle();
      const c = app.inkFor({ x: e.x, y: e.y, w: e.w, h: e.h });
      app.edit(doc => { doc.pages[app.pageIndex].background.color = '#ffffff'; });
      return c;
    });
    check('an empty picture frame on a dark page does not make the letters dark', ink.toLowerCase() === '#ffffff', ink);
    const [arc] = await texts(kept, [{ text: 'Bogen', x: 45, y: 40, w: 60, h: 20, fontSize: 24, curve: 40, fit: 'none', wrap: false, align: 'center' }]);
    await typeInto(kept, arc, 'Herzlich willkommen im Hofladen Wiesengrund'); await keysOf(kept, 'Escape');
    const arcInk = await kept.evaluate(id => { const b = document.querySelector(`#dt-page g[data-el-id="${id}"]`).getBoundingClientRect(); const s = document.querySelector('#dt-page').getBoundingClientRect(); return { left: b.left - s.left, right: s.right - b.right }; }, arc);
    check('longer words on an arc stay on the page', arcInk.left >= -1 && arcInk.right >= -1, JSON.stringify(arcInk));
    const [first, second] = await texts(kept, [{ text: 'Oben', x: 20, y: 20, w: 60, h: 12 }, { text: 'Unten', x: 20, y: 40, w: 60, h: 12 }]);
    await kept.evaluate(ids => { const app = window.DtDesigner.app; app.select(ids); app.group(); app.select([]); }, [first, second]); await rest(kept);
    await openText(kept, second, 0.2); await rest(kept);
    f = await typing(kept);
    check('a double click on a text in a group opens it', f.open && f.words === 'Unten', JSON.stringify(f));
    await writeIn(kept, 'Neu'); await keysOf(kept, 'Escape');

    // the steps of a sample come and go with the style that was given in between
    current = 'redo in the field: ';
    const [sample] = await texts(kept, [{ text: '{{Name}}', x: 20, y: 20, w: 80, h: 14 }]);
    await openText(kept, sample); await writeIn(kept, 'Berta'); await pressTool(kept, 'Fett'); await rest(kept);
    await kept.evaluate(() => window.DtDesigner.app.editing.focus()); await rest(kept);
    const heavy = async () => (await nodeOf(kept, sample)).fontWeight;
    const bold = await heavy();
    await keysOf(kept, 'Control+z', 'Control+z'); const backAt = [await heavy(), (await typing(kept)).samples.Name];
    await keysOf(kept, 'Control+y', 'Control+y'); const againAt = [await heavy(), (await typing(kept)).samples.Name];
    check('back and forth ends where it was', bold >= 600 && backAt[0] < 600 && againAt[0] === bold && againAt[1] === 'Berta', JSON.stringify([bold, backAt, againAt]));
    await keysOf(kept, 'Escape');
    await keptContext.close();

    // the same with a finger: a button runs in the moment the finger leaves it, the field has the keys until then
    current = 'typed words on a phone: ';
    const tapContext = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const tapPage = await tapContext.newPage();
    watch(tapPage, 'typed words on a phone');
    await login(tapPage, accounts.designer);
    await openDesigner(tapPage, base, (await createDesign(tapPage, postJson, { preset: 'label-150x100' })).id);
    const [tapped] = await texts(tapPage, [{ text: 'Alt', x: 20, y: 30, w: 100, h: 14 }]);
    const tapAt = await tapPage.evaluate(i => { const b = window.DtDesigner.canvas.clientRectOf(i); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, tapped);
    await tapPage.touchscreen.tap(tapAt.x, tapAt.y); await tapPage.touchscreen.tap(tapAt.x, tapAt.y); await tapPage.waitForSelector('.dt-textedit'); await rest(tapPage);
    await tapPage.keyboard.press('Control+a'); await tapPage.keyboard.type('Vom Handy');
    await tapPage.tap('.dt-addpage'); await rest(tapPage);
    check('"+" keeps them', JSON.stringify(await wordsOf(tapPage)) === '["Vom Handy",""]', JSON.stringify(await wordsOf(tapPage)));
    const dots = await tapPage.$eval('.dt-thumb__more', b => { const r = b.getBoundingClientRect(); const a = getComputedStyle(b, '::after'); return { w: parseFloat(a.width), h: parseFloat(a.height), seen: r.width }; });
    check('the menu of a page is as large as a finger', dots.w >= 43.5 && dots.h >= 43.5, JSON.stringify(dots));
    await tapPage.evaluate(id => { const D = window.DtDesigner; D.app.setPage(0); D.app.select([id]); const r = D.canvas.clientRectOf(id); D.menu.open(D.contextItems(D.app.element(id)), { x: r.left + 20, y: r.top + 10 }); }, tapped);
    await tapPage.waitForSelector('.dt-menu');
    check('its menus name no keys', await tapPage.$$eval('.dt-menu__kbd', l => l.length > 0 && l.every(k => getComputedStyle(k).display === 'none')));
    await tapContext.close();
  }

  // ---------------------------------------------------------------------------------------- done
  current = 'console: ';
  check('no console errors and no CSP violations', problems.length === 0, problems.slice(0, 6).join(' | '));
  check('leaving with unsaved changes never asked (autosave): no beforeunload dialog during the check', !dialogs.includes('beforeunload'), dialogs.join(','));
  await browser.close();

  let failed = 0;
  for (const r of results) {
    if (!r.ok) { failed++; }
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail ? ' – ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);

  async function rightClickNode(p, id) {
    const geo = await geometry(p, id);
    await p.mouse.click(geo.cx, geo.cy, { button: 'right' });
    await p.waitForSelector('.dt-menu');
  }
})().catch(err => {
  console.error('The check stopped: ' + (err && err.stack || err));
  for (const r of results) { console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail ? ' – ' + r.detail : ''}`); }
  if (problems.length) { console.log('Problems: ' + problems.join('\n')); }
  process.exit(1);
});
