// Checks what the editor tells a program that draws the toolbar in its own window (docs/HOST.md, "The row of options"), with a program that is made of a few lines in the page. It selects one element of
// every kind, compares the description with what stands in the hidden toolbar, presses every control, looks at every form and menu, puts another value into every field and reads it back. A control or a
// field that was added to the editor and does not describe itself fails here. The same in English, where no German word may be left. Zero console errors are part of the result.
//
//   node options-check.js [base url, default http://localhost:3043] [--only text,shape,...]
//
// Accounts: tests/e2e/test-account.json (see lib.js).
const lib = require('./lib.js');
const E = require('./editor-lib.js');

const args = process.argv.slice(2);
const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson, uploadImage } = lib(args);
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1].split(',') : null;

const results = [];
let current = '';
const check = (name, ok, detail) => { results.push({ name: current + name, ok: !!ok, detail }); };

const FORM_KINDS = ['slider', 'number', 'choice', 'list', 'toggle', 'switch', 'colour', 'paint', 'buttons', 'tiles', 'pick', 'heading', 'hint'];
const ROW_KINDS = ['button', 'colour', 'font', 'size', 'slider', 'input', 'slots', 'title', 'note', 'status'];
/** They leave the row alone and open something the page draws itself: a dialog, the pictures, the icons. */
const IN_PAGE = /^(Bild wählen|Bild ersetzen|Hintergrundbild|Größe ändern|Icon ersetzen|Zuschneiden)$/;

/** The program: what the page says is kept in window.__said, and window.__order says something to it and resolves with the answer. */
function program(language) {
  const handlers = {};
  window.__said = { count: 0, options: null, pictures: {} };
  window.DtHost = {
    version: 1, language, locale: language === 'de' ? 'de-DE' : 'en-GB', native: ['head', 'options'],
    send: (name, value) => { if (name === 'options') { window.__said.options = value; window.__said.count++; } if (name === 'picture') { window.__said.pictures[value.name] = value; } },
    on: (name, handler) => { handlers[name] = handler; },
  };
  let n = 0;
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); await window.DtDesigner.canvas.whenIdle(); await new Promise(r => setTimeout(r, 0)); return window.__said.options; };
  window.__settle = settle;
  window.__order = async (what, more) => { handlers.option(JSON.stringify(Object.assign({ n: ++n, do: what }, more))); const said = await settle(); return Object.assign({ asked: n }, said); };
  window.__picture = async name => { handlers.picture(name); for (let i = 0; i < 100 && !window.__said.pictures[name]; i++) { await new Promise(r => setTimeout(r, 30)); } const p = window.__said.pictures[name]; return p ? { size: p.blob.size, type: p.blob.type, scale: p.scale, mask: p.mask } : null; };
}

const settled = page => page.evaluate(() => window.__settle());
const order = (page, what, more) => page.evaluate(({ w, m }) => window.__order(w, m), { w: what, m: more });
const depth = page => page.evaluate(() => window.DtDesigner.app.undoStack.length);
const back = (page, to) => page.evaluate(async d => { const app = window.DtDesigner.app; while (app.undoStack.length > d) { app.undo(); } await window.__settle(); }, to);
const all = said => said.row.concat(said.rest).filter(Boolean);

/** Another value than the one that is there. */
function other(field, now) {
  if (field.kind === 'slider' || field.kind === 'number') {
    const low = Math.max(field.min, -50), high = Math.min(field.max, 50), step = field.step || 1;
    const value = Math.round((low + (high - low) * 0.4) / step) * step;
    return Number((Math.abs(value - now) < step / 2 ? value + step : value).toFixed(4));
  }
  if (field.kind === 'toggle' || field.kind === 'switch') { return !now; }
  if (field.kind === 'colour' || field.kind === 'paint') { return now === '#123456' ? '#654321' : '#123456'; }
  return (field.options.find(o => o.value !== now) || field.options[0]).value;
}

const same = (field, a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= (field.step || 1) / 2 + 1e-6 : JSON.stringify(a) === JSON.stringify(b);

async function lookAtForm(page, key, form, keepsSwitches) {
  const where = `"${key}": `;
  const seen = await page.evaluate(() => {
    const el = window.DtDesigner.popover.element();
    const loose = Array.from(el.querySelectorAll('input, select, textarea, button')).filter(x => { for (let p = x; p && p !== el.parentNode; p = p.parentNode) { if (p._ui) { return false; } } return true; });
    return { hidden: el.hidden && !el.getClientRects().length, inputs: loose.filter(x => x.tagName !== 'BUTTON').map(x => x.outerHTML.slice(0, 120)), buttons: loose.filter(x => x.tagName === 'BUTTON').length };
  });
  check(where + 'the page does not draw the flyout itself', seen.hidden);
  check(where + 'every field of the page is in the form', !seen.inputs.length, seen.inputs.join(' | '));
  const plain = form.fields.filter(f => f.kind === 'buttons').reduce((sum, f) => sum + f.options.length, 0);
  check(where + 'and every button', plain >= seen.buttons, plain + ' of ' + seen.buttons);
  check(where + 'the kinds are those of the contract', form.fields.length > 0 && form.fields.every(f => FORM_KINDS.includes(f.kind)), form.fields.map(f => f.kind).join(','));
  check(where + 'no key comes twice', new Set(form.fields.map(f => f.key)).size === form.fields.length, form.fields.map(f => f.key).join(','));
  const nameless = form.fields.filter(f => !f.title || (f.options && !f.options.every(o => typeof o === 'object' ? o.text || o.detail : true)));
  check(where + 'every field and every option has words', !nameless.length, JSON.stringify(nameless).slice(0, 200));
  const bad = [];
  for (const field of form.fields.filter(f => f.kind !== 'heading' && f.kind !== 'hint' && !form.hidden.includes(f.key) && !form.off.includes(f.key) && !(keepsSwitches && ['switch', 'tiles'].includes(f.kind)))) {
    if (/hochladen|Weitere Schriften|Upload|More fonts/.test((field.options || []).map(o => o.text).join())) { continue; }   // they leave the flyout for a dialog
    const value = other(field, form.values[field.key]);
    const said = await order(page, 'fill', { form: form.id, key: field.key, value });
    if (!said.form || said.form.id !== form.id) { bad.push(field.key + ': the form has gone'); break; }
    if (said.n !== said.asked) { bad.push(field.key + ': answered ' + said.n + ' for ' + said.asked); }
    // buttons that do something (align, a look) have no value of their own
    if (field.kind !== 'buttons' && !same(field, said.form.values[field.key], value)) { bad.push(`${field.key}: ${JSON.stringify(value)} became ${JSON.stringify(said.form.values[field.key])}`); }
  }
  check(where + 'every field takes a value', !bad.length, bad.join(' | '));
  return form.fields.length;
}

async function lookAtMenu(page, key, menu) {
  const where = `"${key}": `;
  const items = menu.items.filter(Boolean);
  check(where + 'the menu has words', items.length > 0 && items.every(i => i.label), JSON.stringify(items).slice(0, 160));
  check(where + 'and the page draws none', !(await page.evaluate(() => window.DtDesigner.menu.isOpen())));
  const at = menu.items.findIndex(i => i && !i.items && !i.disabled && !i.header && !i.checked && !/…$/.test(i.label));
  if (at >= 0) {
    const before = await depth(page);
    const said = await order(page, 'choose', { id: menu.id, at: [at] });
    check(where + 'an entry does something and the menu is gone', (await depth(page)) > before && said.menu === null, menu.items[at].label);
  }
}

/** Everything of what is selected now. */
async function lookAt(page, name, wanted) {
  current = name + ': ';
  const said = await settled(page);
  check('the kind is told', said.kind === wanted.kind, said.kind);
  const there = await page.evaluate(() => { const p = window.DtDesigner.toolbar.parts(); return { row: p.bar.length, rest: p.fixed.length, seen: document.getElementById('dt-ctx').getClientRects().length }; });
  check('the page hides its own row', there.seen === 0);
  check('everything of the toolbar is described', said.row.length === there.row && all(said).length >= there.rest && all(said).every(c => ROW_KINDS.includes(c.kind) && c.key && c.label), JSON.stringify(all(said).filter(c => !ROW_KINDS.includes(c.kind) || !c.key)));
  check('no key comes twice', new Set(all(said).map(c => c.key)).size === all(said).length, all(said).map(c => c.key).join(','));
  check('a button has an icon or words', all(said).every(c => c.kind !== 'button' || c.icon || c.text), JSON.stringify(all(said).filter(c => c.kind === 'button' && !c.icon && !c.text)));
  check('who leaves first is on the row', said.leave.every(k => said.row.some(c => c && c.key === k)), said.leave.join(','));
  for (const key of wanted.keys || []) { check(`"${key}" is there`, all(said).some(c => c.key === key), all(said).map(c => c.key).join(',')); }
  let forms = 0, menus = 0, fields = 0;
  for (const control of all(said).filter(c => !c.off && !c.hidden && ['button', 'colour', 'font'].includes(c.kind) && !IN_PAGE.test(c.key) && !/^Als Hintergrund/.test(c.key))) {
    const before = await depth(page);
    const now = await order(page, 'press', { key: control.key, x: 100, width: 80 });
    if (now.form) {
      forms++;
      fields += await lookAtForm(page, control.key, now.form);
      check(`"${control.key}": it said that something opens`, control.opens);
      check(`"${control.key}": the form belongs to it`, now.form.key === control.key && !!now.form.title, now.form.key);
      const closed = await order(page, 'close', { id: now.form.id });
      check(`"${control.key}": the window closes it`, closed.form === null && !(await page.evaluate(() => window.DtDesigner.popover.isOpen())));
    } else if (now.menu) {
      menus++;
      await lookAtMenu(page, control.key, now.menu);
    } else {
      check(`"${control.key}": it says that it opens something only when it does`, !control.opens, JSON.stringify(control));
      check(`"${control.key}": it changes the design`, (await depth(page)) !== before);
    }
    await back(page, before);
  }
  check('it has forms or menus', forms + menus > 0, `${forms} forms with ${fields} fields, ${menus} menus`);
  return said;
}

const add = (page, kind, extra) => page.evaluate(({ k, x }) => { const D = window.DtDesigner; const made = D.app.addElement(k, x || null); return typeof made === 'string' ? made : made && made.id ? made.id : D.app.sel[0]; }, { k: kind, x: extra });

const sections = {
  page: async page => { await E.selectIds(page, []); await lookAt(page, 'page', { kind: 'page', keys: ['Hintergrundfarbe', 'Hintergrundbild', 'Falz (Klappkarte)', 'Größe ändern'] }); },
  text: async page => {
    await add(page, 'text', { text: 'Sommerfest im Garten' });
    const said = await lookAt(page, 'text', { kind: 'text', keys: ['Schrift', 'Schriftgröße', 'Textfarbe', 'Fett', 'Effekte', 'Position', 'Textfeld', 'Liste', 'Transparenz'] });
    const size = said.row.find(c => c && c.kind === 'size');
    check('the size has a number, the usual ones and its two buttons', size.value > 0 && !size.mixed && size.options.length > 20 && size.less && size.more, JSON.stringify(size));
    const larger = await order(page, 'press', { key: size.key, part: 'more' });
    check('one step larger', larger.row.find(c => c && c.kind === 'size').value > size.value);
    const typed = await order(page, 'fill', { key: size.key, value: 33 });
    check('a number that is typed', typed.row.find(c => c && c.kind === 'size').value === 33);
    const bold = await order(page, 'press', { key: 'Fett' });
    check('"Fett" is on afterwards', bold.row.find(c => c && c.key === 'Fett').on !== said.row.find(c => c && c.key === 'Fett').on);
    // while words are typed the row works on them and the field stays open
    const id = await page.evaluate(() => window.DtDesigner.app.sel[0]);
    await page.evaluate(i => window.DtDesigner.canvas.startTextEdit(i), id);
    await page.keyboard.press('Control+A');
    const colour = await order(page, 'press', { key: 'Textfarbe' });
    await order(page, 'fill', { form: colour.form.id, key: colour.form.fields[0].key, value: '#ff0000', moving: true });
    const steps = await depth(page);
    await order(page, 'fill', { form: colour.form.id, key: colour.form.fields[0].key, value: '#00aa00', moving: true });
    check('what moves is one step of undo', (await depth(page)) === steps);
    await order(page, 'close', { id: colour.form.id });
    check('an open text stays open and keeps the keys', await page.evaluate(() => !!window.DtDesigner.app.editing && document.activeElement !== document.body));
    await page.keyboard.press('Escape');
    // pictures
    const font = await order(page, 'press', { key: 'Schrift' });
    const list = font.form.fields.find(f => f.kind === 'pick');
    check('the fonts come in groups, each with a picture', list.options.length > 20 && list.options.every(o => o.group && /^font:/.test(o.picture)), String(list.options.length));
    const letters = await page.evaluate(name => window.__picture(name), list.options[list.options.length - 1].picture);
    check('a font is drawn in its own letters, for any colour', letters && letters.type === 'image/png' && letters.size > 200 && letters.mask && letters.scale === 2, JSON.stringify(letters));
    const effects = await order(page, 'press', { key: 'Effekte' });
    check('another flyout takes the place of the first', effects.form.id !== font.form.id && effects.form.key === 'Effekte');
    const presets = effects.form.fields.find(f => f.kind === 'tiles');
    const drawn = await page.evaluate(names => Promise.all(names.map(n => window.__picture(n))), presets.options.map(o => o.picture));
    check('every effect has its picture', drawn.length === 7 && drawn.every(p => p && p.size > 300 && !p.mask), JSON.stringify(drawn.map(p => p && p.size)));
    const shadow = effects.form.fields.find(f => f.kind === 'switch');
    const more = await order(page, 'fill', { form: effects.form.id, key: shadow.key, value: true });
    check('a switch brings its fields, in the same flyout', more.form.id === effects.form.id && more.form.fields.length > effects.form.fields.length, effects.form.fields.length + ' to ' + more.form.fields.length);
    await lookAtForm(page, 'Effekte, with a shadow', more.form, true);
    await page.mouse.click(700, 700);
    check('a press in the page closes the flyout', (await settled(page)).form === null);
  },
  shape: async page => {
    await add(page, 'star');
    await lookAt(page, 'shape', { kind: 'shape', keys: ['Füllung', 'Rand', 'Form', 'Spiegeln'] });
    const fill = await order(page, 'press', { key: 'Füllung' });
    const field = fill.form.fields[0];
    check('a fill may be none or a gradient, and has colours to choose from', field.none && field.gradients.length === 10 && field.sets.length >= 1, JSON.stringify(field).slice(0, 160));
    const gradient = { angle: 90, stops: [{ offset: 0, color: '#112233' }, { offset: 1, color: '#445566' }] };
    const graded = await order(page, 'fill', { form: fill.form.id, key: field.key, value: gradient });
    check('a gradient', graded.form.values[field.key].stops.length === 2 && graded.row.find(c => c && c.key === 'Füllung').value.angle === 90);
    const none = await order(page, 'fill', { form: fill.form.id, key: field.key, value: null });
    check('none', none.form.values[field.key] === null);
  },
  line: async page => { await add(page, 'line'); await lookAt(page, 'line', { kind: 'line', keys: ['Linienfarbe', 'Linienstärke und -art', 'Linienenden'] }); },
  icon: async page => {
    await add(page, 'icon', { icon: 'heart' });
    await lookAt(page, 'icon', { kind: 'icon', keys: ['Icon ersetzen', 'Iconfarbe', 'Strichstärke'] });
    const said = await order(page, 'press', { key: 'Icon ersetzen', x: 320, width: 90 });
    const at = await page.evaluate(() => { const p = window.DtDesigner.popover.element(); return { x: p.offsetLeft, y: p.offsetTop, w: p.offsetWidth }; });
    check('the icons to choose from are drawn by the page, below their button', said.form === null && at.w > 200 && at.x === 320 && at.y === 8, JSON.stringify(at));
    await page.evaluate(() => window.DtDesigner.popover.close());
  },
  image: async (page, key) => {
    const natural = { source: { asset: key }, w: 40, h: 40 };
    await add(page, 'image', natural);
    await lookAt(page, 'image', { kind: 'image', keys: ['Bild ersetzen', 'Zuschneiden', 'Anpassen', 'Form', 'Rand', 'Ecken', 'Einpassen', 'Spiegeln'] });
    await order(page, 'press', { key: 'Zuschneiden' });
    await page.waitForFunction(() => window.DtDesigner.crop.active(), null, { timeout: 5000 });
    const crop = await settled(page);
    check('cropping has a row of its own', crop.mode && all(crop).map(c => c.kind).join(',') === 'title,slider,button,button,button' && all(crop).some(c => c.main), JSON.stringify(crop.row));
    const zoom = crop.row.find(c => c && c.kind === 'slider');
    const zoomed = await order(page, 'fill', { key: zoom.key, value: 250, moving: true });
    check('its slider zooms', zoomed.row.find(c => c && c.kind === 'slider').value === 250 && Math.round(await page.evaluate(() => window.DtDesigner.crop.state().zoom)) === 250);
    const after = await order(page, 'press', { key: 'Fertig' });
    check('"Fertig" ends it', !after.mode && after.kind === 'image');
  },
  strip: async (page, key) => {
    await add(page, 'strip', { items: [{ asset: key }, null, null] });
    const said = await lookAt(page, 'strip', { kind: 'strip', keys: ['Platz hinzufügen', 'Abstand und Ausrichtung', 'Form', 'Rand'] });
    const slots = said.row.find(c => c && c.kind === 'slots');
    check('its places', slots.slots.length === 3 && slots.slots[0].picture === 'asset:' + key && slots.slots[1].icon === 'plus' && slots.slots.every(s => s.title && s.more), JSON.stringify(slots.slots));
    const picture = await page.evaluate(name => window.__picture(name), slots.slots[0].picture);
    check('with a small picture', picture && picture.size > 100, JSON.stringify(picture));
    const opened = await order(page, 'press', { key: slots.key, part: '0:menu' });
    check('the menu of a place', opened.menu.key === slots.key && opened.menu.items.length > 5 && opened.menu.items.some(i => i && i.items && i.items.length) && opened.menu.items.some(i => i && i.disabled && i.reason), JSON.stringify(opened.menu).slice(0, 200));
    const at = opened.menu.items.findIndex(i => i && i.label === 'Nach rechts');
    const moved = await order(page, 'choose', { id: opened.menu.id, at: [at] });
    check('moves a picture', moved.row.find(c => c && c.kind === 'slots').slots[1].picture === 'asset:' + key);
  },
  qr: async page => {
    await add(page, 'qr', { value: 'https://example.com' });
    await lookAt(page, 'qr', { kind: 'qr', keys: ['Inhalt des QR-Codes', 'Meldung', 'Farbe', 'Hintergrund des Codes', 'Fehlerkorrektur'] });
    const empty = await order(page, 'fill', { key: 'Inhalt des QR-Codes', value: '' });
    const status = empty.row.find(c => c && c.kind === 'status');
    check('an empty one says what is missing', !status.hidden && status.text.length > 10, JSON.stringify(status));
    const filled = await order(page, 'fill', { key: 'Inhalt des QR-Codes', value: 'Hallo' });
    check('and is quiet again', filled.row.find(c => c && c.kind === 'status').hidden && filled.row.find(c => c && c.kind === 'input').value === 'Hallo');
  },
  barcode: async page => {
    await add(page, 'ean13');
    await lookAt(page, 'barcode', { kind: 'barcode', keys: ['Wert des Barcodes', 'Format', 'Zahlen unter dem Code'] });
  },
  several: async page => {
    const a = await add(page, 'text', { text: 'Eins', fontSize: 20 });
    const b = await add(page, 'text', { text: 'Zwei', fontSize: 44 });
    const c = await add(page, 'rect');
    await E.selectIds(page, [a, b]);
    const texts = await settled(page);
    check('two texts of two sizes are mixed', texts.kind === 'text' && texts.row.find(x => x && x.kind === 'size').mixed === true && all(texts).some(x => x.key === 'Verteilen'), JSON.stringify(texts.row.find(x => x && x.kind === 'size')));
    await E.selectIds(page, [a, b, c]);
    await lookAt(page, 'several', { kind: 'multi', keys: ['Ausrichten', 'Verteilen', 'Position'] });
    await page.evaluate(() => window.DtDesigner.cmd.group());
    await lookAt(page, 'group', { kind: 'group', keys: ['Ausrichten', 'Position'] });
    // the small bar at the element finds no place when the element fills the view: its commands go into "Mehr"
    current = 'several: ';
    check('the commands of the small bar are not in "Mehr" while it stands at the element', !all(await settled(page)).some(x => /^quick:/.test(x.key)));
    await page.evaluate(async () => { const D = window.DtDesigner; const e = D.app.addElement('rect'); D.app.setProps(D.app.sel, { x: -200, y: -200, w: 900, h: 900 }, {}); await window.__settle(); return e; });
    await page.waitForTimeout(100);
    const homeless = await settled(page);
    const quick = homeless.rest.filter(x => x && /^quick:/.test(x.key));
    check('without a place they are', quick.length >= 4 && quick.every(x => x.icon && x.word), quick.map(x => x.key).join(','));
    const count = () => page.evaluate(() => window.DtDesigner.app.elements().length);
    const n = await count();
    await order(page, 'press', { key: 'quick:duplicate' });
    check('and work', (await count()) === n + 1);
  },
};

/** No German is left in what an English program is told. */
async function english(page) {
  current = 'english: ';
  const words = [];
  const collect = said => {
    const take = o => { if (o && typeof o === 'object') { for (const [k, v] of Object.entries(o)) { if (typeof v === 'string' && ['label', 'title', 'text', 'word', 'reason', 'placeholder', 'none', 'group', 'less', 'more', 'detail'].includes(k)) { words.push(v); } else { take(v); } } } };
    take(said.row); take(said.rest); take(said.form); take(said.menu);
  };
  for (const [kind, extra] of [[null], ['text', { text: 'Hello' }], ['star'], ['line'], ['icon', { icon: 'heart' }], ['image'], ['strip'], ['qr', { value: 'x' }], ['ean13']]) {
    if (kind) { await add(page, kind, extra); } else { await E.selectIds(page, []); }
    const said = await settled(page);
    collect(said);
    for (const control of all(said).filter(c => c.opens && !c.off && !c.hidden)) {
      const now = await order(page, 'press', { key: control.key });
      collect(now);
      if (now.form) { await order(page, 'close', { id: now.form.id }); }
      if (now.menu) { await order(page, 'close', { id: now.menu.id }); }
      await page.evaluate(() => window.DtDesigner.popover.close());
    }
  }
  const german = [...new Set(words.filter(w => /[äöüßÄÖÜ]|\b(und|oder|der|die|das|den|mit|für|von|auf|Keine?|Bild|Schrift|Farbe|Rand|Seite|Oben|Unten|Links|Rechts|Mitte|Kreis|Stern|Hell|Weich|Platz)\b/.test(w)))];
  check('no German word is left', words.length > 300 && !german.length, german.slice(0, 12).join(' | ') + ' (' + words.length + ' texts)');
}

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const context = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  await context.addInitScript(program, 'de');
  const page = await context.newPage();
  watch(page, 'options');
  if (!await login(page, accounts.designer)) { throw new Error('Anmeldung des Gestalters fehlgeschlagen.'); }
  const picture = await uploadImage(page, 'optionen');
  for (const name of Object.keys(sections)) {
    if (only && !only.includes(name)) { continue; }
    current = name + ': ';
    try {
      const made = await E.createDesign(page, postJson, { preset: 'price-tag' });
      await E.openDesigner(page, base, made.id);
      await sections[name](page, picture.key);
      if (await page.evaluate(() => window.DtDesigner.crop.active())) { await page.keyboard.press('Escape'); }
      await page.evaluate(() => window.DtDesigner.save.flush());
    } catch (err) { check('ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' / ')); }
  }
  if (!only || only.includes('english')) {
    const other = await newContext(browser, { viewport: { width: 1440, height: 900 }, storageState: await context.storageState() });
    await other.addInitScript(program, 'en');
    // the page of a program has the English texts; this browser gets them the same way
    await other.route(/\/Designs\/\d+\/Designer/, async route => {
      const answer = await route.fetch();
      const html = (await answer.text()).replace(/(<script src="\/js\/dt-text\.js[^>]*><\/script>)/, '$1<script src="/js/dt-text.en.js"></script><script src="/js/dt-text.program.js"></script>');
      await route.fulfill({ response: answer, body: html });
    });
    const second = await other.newPage();
    watch(second, 'english');
    const made = await E.createDesign(page, postJson, { preset: 'price-tag' });
    await E.openDesigner(second, base, made.id);
    try { await english(second); } catch (err) { check('ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' / ')); }
  }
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
