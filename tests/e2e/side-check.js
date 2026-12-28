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

const KINDS = ['search', 'chips', 'list', 'heading', 'back', 'button', 'hint', 'icon', 'drop', 'colours', 'tiles', 'layers', 'step', 'buttons', 'form', 'picture', 'card', 'alert'];
const LOOKS = ['paper', 'icon', 'media', 'template', 'combo', 'row'];
const AREAS = ['templates', 'elements', 'uploads', 'text', 'brand', 'layers', 'data'];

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
/** All of them, also those inside a card. */
const every = now => ((now.panel && now.panel.blocks) || []).flatMap(b => [b].concat(b.blocks || []));
const area = async (page, id) => { const now = await said(page); if (now.current !== id || now.panel.back) { await order(page, 'area', { id }); } return until(page, s => s.current === id && s.panel && s.panel.blocks && s.panel.blocks.length > 1, 'the area ' + id + ' opens'); };

/** Everything of an area as it is now. */
async function lookAt(page) {
  // what the window has heard belongs to what stands in the panel
  await page.waitForTimeout(150);
  const now = await said(page);
  const list = now.panel.blocks;
  check('the page draws neither the areas nor the panel', (await page.evaluate(() => ['dt-rail', 'dt-panel'].reduce((sum, id) => sum + document.getElementById(id).getClientRects().length, 0))) === 0);
  check('the kinds are those of the contract', list.every(b => KINDS.includes(b.kind)), list.map(b => b.kind).join(','));
  const all = every(now);
  check('no key comes twice', new Set(all.map(b => b.key)).size === all.length, all.map(b => b.key).join(','));
  const mute = all.filter(b => b.kind !== 'icon' && b.kind !== 'tiles' && !(b.title || b.text || b.parts || b.colours || b.rows || b.buttons || b.form));
  check('everything has words', !mute.length, JSON.stringify(mute).slice(0, 200));
  // Whatever can be used in the panel and does not say itself what it is (D.ui.*) has to be one of these.
  const loose = await page.evaluate(() => {
    const body = document.getElementById('dt-panel-body');
    const own = el => { for (let p = el; p && p !== body; p = p.parentNode) { if (p.hidden || (p._ui && p._ui.kind !== 'tiles')) { return false; } } return true; };
    return Array.from(body.querySelectorAll('button, input, select, textarea, a[href]')).filter(own).map(el => (el.getAttribute('aria-label') || el.title || el.textContent || el.placeholder || el.tagName).trim().slice(0, 40));
  });
  const ofLists = await page.evaluate(() => Array.from(document.querySelectorAll('#dt-panel-body select')).filter(s => s._ui && !s.closest('.dt-fieldform')).length);
  const told = blocks(now, 'search').length + blocks(now, 'list').length - ofLists + blocks(now, 'back').length + blocks(now, 'button').length + blocks(now, 'heading').filter(b => b.action).length
    + list.reduce((sum, b, i) => sum + (b.kind === 'buttons' && !(list[i - 1] && list[i - 1].kind === 'form') ? b.buttons.length : 0), 0) + blocks(now, 'alert').reduce((sum, b) => sum + b.lines.filter(l => l.action).length, 0)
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
    if (!['brand', 'layers', 'data'].includes(id)) { await until(page, s => blocks(s, 'tiles').length > 0, 'its tiles'); }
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
  await order(page, 'area', { id: 'comments' });
  now = await until(page, s => s.current === 'comments' && s.panel && s.panel.isPage, 'comments stay a page');
  check('comments are drawn by the page', now.panel.blocks === null && (await page.evaluate(() => document.getElementById('dt-panel').getClientRects().length)) === 1);
  await layers(page);
  await data(page);
  current = 'the end: ';
  await order(page, 'close');
  check('closed', (await said(page)).panel === null);
}

/** The layers of a page with a group: every order, and that the tree of the page agrees. */
async function layers(page) {
  current = 'layers: ';
  const ids = await page.evaluate(() => {
    const app = window.DtDesigner.app;
    app.elements().map(e => e.id).forEach(id => { app.select([id]); app.deleteSelection(); });
    const made = ['rect', 'ellipse', 'text', 'line'].map(kind => { app.addElement(kind); return app.page().elements[app.page().elements.length - 1].id; });
    app.select(made.slice(0, 2));
    app.group();
    return { first: made[0], second: made[1], third: made[2], fourth: made[3], group: app.sel[0] };
  });
  await area(page, 'layers');
  const rows = async () => blocks(await said(page), 'layers')[0].rows;
  const state = () => page.evaluate(() => { const D = window.DtDesigner; const of = list => list.map(e => e.id + (e.children ? '(' + of(e.children) + ')' : '')).join(' '); return of(D.app.page().elements); });
  const press = (item, part) => order(page, 'press', { key: 'layers', item, part });
  let now = await until(page, s => blocks(s, 'layers').length === 1 && blocks(s, 'layers')[0].rows.length === 5, 'the layers');
  await lookAt(page);
  const drawn = () => page.evaluate(() => Array.from(document.querySelectorAll('.dt-layer')).map(li => [li.dataset.id, li.querySelector('.dt-layer__name').textContent, Number(li.getAttribute('aria-level')) - 1, li.classList.contains('is-selected')]));
  check('the rows are those of the tree', JSON.stringify((await rows()).map(r => [r.id, r.title, r.depth, r.selected])) === JSON.stringify(await drawn()), JSON.stringify(await rows()).slice(0, 400));
  check('the front one is first, a group has its children below it', (await rows()).map(r => r.id).join() === [ids.fourth, ids.third, ids.group, ids.second, ids.first].join() && (await rows())[2].open === true && (await rows())[0].open === null && (await rows())[3].depth === 1);
  check('the heading counts them', blocks(now, 'heading')[0].detail === '5', JSON.stringify(blocks(now, 'heading')));
  await press(ids.fourth, 'pick');
  await press(ids.third, 'more');
  check('two are chosen', (await rows()).filter(r => r.selected).map(r => r.id).join() === [ids.fourth, ids.third].join(), JSON.stringify(await rows()).slice(0, 400));
  await press(ids.group, 'fold');
  check('a closed group hides its children', (await rows()).length === 3 && (await rows())[2].open === false);
  await press(ids.group, 'fold');
  await press(ids.group, 'eye');
  check('a hidden group takes its children along', (await rows()).slice(2).every(r => r.dim) && (await rows()).filter(r => r.hidden).length === 1);
  await press(ids.group, 'eye');
  await press(ids.third, 'lock');
  check('a locked one', (await rows()).filter(r => r.locked).map(r => r.id).join() === ids.third);
  await press(ids.third, 'lock');
  await order(page, 'fill', { key: 'layers', item: ids.third, value: '  Dach ' });
  check('has another name', (await rows())[1].title === 'Dach', (await rows())[1].title);
  const move = (item, to, where) => order(page, 'move', { key: 'layers', item, to, where });
  await move(ids.fourth, ids.group, 'into');
  check('into a group', (await state()) === `${ids.group}(${ids.first} ${ids.second} ${ids.fourth}) ${ids.third}`, await state());
  await move(ids.fourth, ids.first, 'below');
  check('below another one', (await state()) === `${ids.group}(${ids.fourth} ${ids.first} ${ids.second}) ${ids.third}`, await state());
  await move(ids.fourth, ids.third, 'above');
  check('out of it and to the front', (await state()) === `${ids.group}(${ids.first} ${ids.second}) ${ids.third} ${ids.fourth}`, await state());
  await move(ids.group, ids.first, 'above');
  await move(ids.group, ids.group, 'into');
  await move(ids.third, ids.fourth, 'into');
  check('not into itself, and only a group has an inside', (await state()) === `${ids.group}(${ids.first} ${ids.second}) ${ids.third} ${ids.fourth}`, await state());
  await press(ids.fourth, 'down');
  check('one step down', (await state()).endsWith(`${ids.fourth} ${ids.third}`), await state());
  await press(ids.fourth, 'up');
  await page.evaluate(() => window.DtDesigner.app.setBusy(true));
  await until(page, s => blocks(s, 'layers')[0].off, 'nothing can be changed while the assistant works');
  const before = await state();
  await press(ids.third, 'eye');
  await press(ids.third, 'lock');
  await press(ids.third, 'up');
  await move(ids.fourth, ids.group, 'into');
  await order(page, 'fill', { key: 'layers', item: ids.third, value: 'Nein' });
  check('and orders for it do nothing', (await state()) === before && (await rows()).every(r => !r.hidden && !r.locked && r.title !== 'Nein'));
  await press(ids.third, 'pick');
  check('but one can choose', (await rows()).filter(r => r.selected).map(r => r.id).join() === ids.third);
  await page.evaluate(() => window.DtDesigner.app.setBusy(false));
}

/** The fields of a design and the preview with a list. */
async function data(page) {
  current = 'data: ';
  await area(page, 'data');
  const doc = () => page.evaluate(() => JSON.parse(JSON.stringify(window.DtDesigner.app.doc.fields)));
  const card = async key => blocks(await said(page), 'card').find(b => b.title === key);
  const inside = async (key, kind) => ((await card(key)).blocks || []).find(b => b.kind === kind);
  // a design without fields first
  await page.evaluate(() => { const a = window.DtDesigner.app; a.doc.fields.map(f => f.key).forEach(k => a.deleteField(k)); a.elements().map(e => e.id).forEach(id => { a.select([id]); a.deleteSelection(); }); });
  let now = await until(page, s => !blocks(s, 'card').length, 'no fields');
  await lookAt(page);
  const heading = blocks(now, 'heading').find(b => b.action);
  await order(page, 'press', { key: heading.key });
  now = await until(page, s => blocks(s, 'form').length === 1, 'the form of a new field');
  await lookAt(page);
  let form = blocks(now, 'form')[0];
  check('it wants the keys', form.first === true && form.form.fields.length === 4 && blocks(now, 'buttons').some(b => b.buttons.some(i => i.main)), JSON.stringify(form).slice(0, 300));
  const names = form.form.fields.map(f => f.key);
  await order(page, 'fill', { key: form.key, item: names[0], value: '1 falsch', moving: true });
  await order(page, 'press', { key: form.key, part: 'enter' });
  now = await until(page, s => blocks(s, 'form').some(b => b.wrong), 'a wrong key');
  await order(page, 'fill', { key: form.key, item: names[0], value: 'Name', moving: true });
  await order(page, 'fill', { key: form.key, item: names[3], value: 'Apfel', moving: true });
  await order(page, 'press', { key: form.key, part: 'enter' });
  await until(page, s => blocks(s, 'card').length === 1 && !blocks(s, 'form').length, 'the field is there');
  check('with its sample', JSON.stringify((await doc()).map(f => [f.key, f.type, f.sample])) === '[["Name","text","Apfel"]]', JSON.stringify(await doc()));
  for (const [key, type] of [['Preis', 'price'], ['Text', 'multiline'], ['Bild', 'image']]) { await page.evaluate(f => window.DtDesigner.app.addField(f), { key, label: key, type, sample: '' }); }
  await until(page, s => blocks(s, 'card').length === 4, 'four fields');
  await lookAt(page);
  check('each says what it is', blocks(await said(page), 'card').every(b => b.tag && b.detail && b.action && b.blocks.length === 2), JSON.stringify(blocks(await said(page), 'card')).slice(0, 500));
  check('a long sample, and a picture', (await inside('Text', 'form')).form.fields[0].kind === 'lines' && !!(await inside('Bild', 'picture')).text && (await inside('Bild', 'picture')).picture === null);
  // the sample of a field is one step of undo
  const sample = await inside('Name', 'form');
  const fill = (block, item, value, moving) => order(page, 'fill', { key: block.key, item, value, moving });
  for (const text of ['B', 'Bi', 'Birne']) { await fill(sample, sample.form.fields[0].key, text, true); }
  await fill(sample, sample.form.fields[0].key, 'Birne', false);
  check('the sample is typed', (await doc())[0].sample === 'Birne', JSON.stringify((await doc())[0]));
  await page.evaluate(() => window.DtDesigner.app.undo());
  check('in one step', (await doc())[0].sample === 'Apfel', JSON.stringify((await doc())[0]));
  check('and the field shows that', Object.values((await inside('Name', 'form')).form.values)[0] === 'Apfel', JSON.stringify((await inside('Name', 'form')).form.values));
  // into a text
  await page.evaluate(() => { const a = window.DtDesigner.app; const t = a.addElement('text', { text: 'Preis: ' }); void t; });
  const into = await inside('Preis', 'buttons');
  await order(page, 'press', { key: into.key, part: into.buttons[0].key });
  check('a placeholder goes into the chosen text', (await page.evaluate(() => window.DtDesigner.app.elements().some(e => e.type === 'text' && e.text.includes('{{Preis}}')))), await page.evaluate(() => JSON.stringify(window.DtDesigner.app.elements().map(e => e.text))));
  await until(page, s => blocks(s, 'card').some(b => b.title === 'Preis' && b.detail === '1×'), 'it is used once');
  // the settings of a field
  await order(page, 'press', { key: (await card('Preis')).key });
  await until(page, s => blocks(s, 'card').some(b => b.title === 'Preis' && b.open), 'the card is open');
  await lookAt(page);
  form = (await card('Preis')).blocks.filter(b => b.kind === 'form')[1];
  check('key, label, kind and decimals', form.form.fields.length === 5 && form.form.hidden.length === 1, JSON.stringify(form.form).slice(0, 500));
  const field = n => form.form.fields[n].key;
  await fill(form, field(3), '0');
  check('decimals', (await doc()).find(f => f.key === 'Preis').decimals === 0);
  await fill(form, field(0), 'Name', true);
  check('a key on its way changes nothing', (await doc()).some(f => f.key === 'Preis'));
  await fill(form, field(0), 'Name', false);
  await until(page, s => blocks(s, 'card').some(b => (b.blocks || []).some(x => x.wrong)), 'a key that is taken');
  await fill(form, field(0), 'Betrag', false);
  await until(page, s => blocks(s, 'card').some(b => b.title === 'Betrag' && b.open), 'another key');
  check('also in the text', await page.evaluate(() => window.DtDesigner.app.elements().some(e => e.type === 'text' && e.text.includes('{{Betrag}}'))));
  // what is missing
  await page.evaluate(() => window.DtDesigner.app.addElement('text', { text: '{{Fehlt}}' }));
  now = await until(page, s => blocks(s, 'alert').length === 1, 'a placeholder without a field');
  await lookAt(page);
  await order(page, 'press', { key: blocks(now, 'alert')[0].key, part: '0' });
  await until(page, s => !blocks(s, 'alert').length && blocks(s, 'card').some(b => b.title === 'Fehlt'), 'the field is made');
  // only shown when
  await page.evaluate(() => { const a = window.DtDesigner.app; a.select([a.elements()[0].id]); });
  now = await until(page, s => blocks(s, 'list').length === 2, 'the condition of what is chosen');
  const when = blocks(now, 'list')[1];
  await order(page, 'fill', { key: when.key, value: 'Name' });
  check('its condition', !!when.label && (await page.evaluate(() => window.DtDesigner.app.elements()[0].showIf)) === 'Name');
  // a list
  const lists = blocks(await said(page), 'list')[0];
  await order(page, 'fill', { key: lists.key, value: lists.options.find(o => o.text.startsWith('Spalte')).value });
  now = await until(page, s => blocks(s, 'step').length === 1, 'the rows of a list');
  check('the first of two rows', blocks(now, 'step')[0].text === 'Zeile 1 von 2' && blocks(now, 'step')[0].on.title && !blocks(now, 'step')[0].on.off, JSON.stringify(blocks(now, 'step')));
  await order(page, 'press', { key: 'step', part: 'on' });
  await until(page, s => blocks(s, 'step')[0].text === 'Zeile 2 von 2', 'the next row');
  await order(page, 'press', { key: 'step', part: 'back' });
  await until(page, s => blocks(s, 'step')[0].text === 'Zeile 1 von 2', 'and back');
  await lookAt(page);
  await order(page, 'fill', { key: lists.key, value: '' });
  await until(page, s => !blocks(s, 'step').length, 'the samples again');
  // gone
  const used = (await card('Bild')).key;
  await order(page, 'press', { key: used });
  await until(page, s => blocks(s, 'card').some(b => b.title === 'Bild' && b.open), 'the field of a picture is open');
  const last = (await card('Bild')).blocks.filter(b => b.kind === 'buttons').pop();
  await order(page, 'press', { key: last.key, part: last.buttons.find(i => i.danger).key });
  await until(page, s => !blocks(s, 'card').some(b => b.title === 'Bild'), 'a field is taken away');
  await page.evaluate(() => window.DtDesigner.app.setBusy(true));
  await until(page, s => every(s).filter(b => b.kind === 'form').every(b => b.form.off.length === b.form.fields.length), 'no field can be used while the assistant works');
  await page.evaluate(() => window.DtDesigner.app.setBusy(false));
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
    every(now).forEach(b => {
      words.push(b.title, b.text, b.action, b.label, b.detail, b.tag);
      (b.buttons || []).forEach(i => words.push(i.text, i.title));
      if (b.form) { b.form.fields.forEach(f => words.push(f.label, f.title)); }
      if (b.kind === 'step') { words.push(b.back.title, b.on.title); }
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
  const run = async (where, work) => { try {
    const design = (await E.createDesign(page, postJson, { preset: 'price-tag' })).id;
    // a list with two rows, for the preview
    const list = (await postJson(page, '/api/items/new-datalist', { name: 'Spalte' })).body;
    const grid = await page.evaluate(async id => (await fetch('/api/datalists/' + id + '/rows')).json(), list.id);
    const saved = await postJson(page, `/api/datalists/${list.id}/rows`, { revision: grid.revision, rows: [1, 2].map(copies => ({ id: null, values: {}, copies, isActive: true })) });
    check('a list with two rows', saved.status === 200, JSON.stringify(saved));
    await E.openDesigner(where, base, design); await work(where); } catch (err) { check('ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' / ')); } };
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
