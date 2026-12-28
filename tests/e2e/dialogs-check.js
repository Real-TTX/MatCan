// Checks what the editor tells a program that draws its dialogs and menus as windows of its own (docs/HOST.md, "Dialogs, questions and menus" and "The view of a print"), with a program that is made of a
// few lines in the page: a new design, another size, the export, the shortcuts, a template, the questions, the browser of the pictures with a catalogue, sharing, the credits, the context menu, the bar of a print. The same in
// English, where no German word may be left, and once without a program: then the dialogs are those of the page. Zero console errors are part of the result.
//
//   node dialogs-check.js [base url, default http://localhost:3043]
//
// Accounts: tests/e2e/test-account.json (see lib.js).
const lib = require('./lib.js');
const E = require('./editor-lib.js');

const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson } = lib(process.argv.slice(2));
const results = [];
let current = '';
const check = (name, ok, detail) => { results.push({ name: current + name, ok: !!ok, detail }); };

/** The program: window.__now(what) is what the page has said last, window.__order says something to it and resolves with the answer. */
function program(language) {
  const handlers = {};
  const pictures = {};
  const now = {};
  const n = { dialog: 0, print: 0 };
  window.DtHost = {
    version: 1, language, locale: language === 'de' ? 'de-DE' : 'en-GB', native: ['head', 'options', 'side', 'foot', 'dialogs', 'print'],
    send: (name, value) => { if (name === 'picture') { pictures[value.name] = value; } else { now[name] = value.same ? Object.assign({}, now[name], { n: value.n }) : value; } },
    on: (name, handler) => { handlers[name] = handler; },
    openPage: () => {}, leave: () => {},
  };
  const wait = async fits => { for (let i = 0; i < 400 && !fits(); i++) { await new Promise(r => setTimeout(r, 15)); } };
  window.__now = what => now[what] || null;
  window.__order = async (name, what, more) => {
    const mine = ++n[name];
    const answer = name === 'dialog' ? 'dialogs' : 'print';
    handlers[name](JSON.stringify(Object.assign({ n: mine, do: what }, more)));
    await wait(() => now[answer].n === mine);
    return now[answer];
  };
  window.__picture = async name => { handlers.picture(name); await wait(() => pictures[name]); const p = pictures[name]; if (!p) { return null; } const i = await createImageBitmap(p.blob); return { width: i.width, height: i.height, mask: !!p.mask }; };
}

const said = (page, what) => page.evaluate(w => window.__now(w), what || 'dialogs');
const order = (page, what, more, name) => page.evaluate(({ n, w, m }) => window.__order(n, w, m), { n: name || 'dialog', w: what, m: more });
async function until(page, fits, name, what) {
  for (let i = 0; i < 400; i++) { const now = await said(page, what); if (now && fits(now)) { return now; } await page.waitForTimeout(20); }
  check(name, false, JSON.stringify(await said(page, what)).slice(0, 500));
  throw new Error('waited for: ' + name);
}
const top = now => now.dialogs[now.dialogs.length - 1];
const open = (page, name) => until(page, now => now.dialogs.length > 0, name).then(top);
const gone = (page, name) => until(page, now => !now.dialogs.length, name + ' is closed');
const field = (dialog, kind) => dialog.form.fields.find(f => f.kind === kind);
const cmd = (page, work) => page.evaluate(w => { new Function('D', w)(window.DtDesigner); }, work);
const seen = page => page.evaluate(() => [...document.querySelectorAll('dialog[open] .mat-dialog__body, dialog[open] form, .dt-menu')].filter(el => el.getClientRects().length).length);

async function german(page) {
  current = 'forms: ';
  await until(page, now => !now.dialogs.length && !now.menu, 'nothing is asked');
  await cmd(page, "D.file.resizeDialog();");
  let d = await open(page, 'the size');
  check('the page does not draw it', (await seen(page)) === 0);
  const pick = field(d, 'pick');
  check('the formats, in groups', pick && pick.options.length > 30 && pick.options.every(o => o.text && o.detail && o.group && o.icon), JSON.stringify(pick && pick.options[0]));
  check('the first button is the one that is meant', d.buttons[0].look === 'main' && d.buttons[1].key === 'cancel');
  d = top(await order(page, 'fill', { id: d.id, key: pick.key, value: 'a4-portrait' }));
  check('a format fills the fields', d.form.values['Breite'] === 210 && d.form.values['Höhe'] === 297 && /210 × 297/.test(d.form.values.summary), JSON.stringify(d.form.values));
  d = top(await order(page, 'fill', { id: d.id, key: 'Breite', value: 123 }));
  check('and a number leaves the format', d.form.values[pick.key] !== 'a4-portrait' && /123/.test(d.form.values.summary), JSON.stringify(d.form.values));
  await order(page, 'close', { id: d.id });
  await gone(page, 'the size');
  check('nothing has changed', (await page.evaluate(() => window.DtDesigner.app.doc.width)) !== 123);
  await order(page, 'press', { id: d.id, key: 'ok' });
  check('an order for one that is gone does nothing', (await page.evaluate(() => window.DtDesigner.app.doc.width)) !== 123);

  await cmd(page, "D.shortcuts.dialog();");
  d = await open(page, 'the shortcuts');
  const keys = field(d, 'keys');
  check('all shortcuts in groups', keys && keys.groups.length > 5 && keys.groups.every(g => g.text && g.rows.length && g.rows.every(r => r.text && r.keys)), JSON.stringify(keys && keys.groups[0]));
  await order(page, 'close', { id: d.id });
  await gone(page, 'the shortcuts');

  await cmd(page, "D.file.downloadDialog();");
  d = await open(page, 'the export');
  const type = d.form.fields[0].key;
  d = top(await order(page, 'fill', { id: d.id, key: type, value: 'png' }));
  check('the kinds of a file', d.form.fields[0].options.map(o => o.value).join() === 'png,jpeg,pdf,svg' && d.form.values[type] === 'png');
  check('how large it gets', /\d+ × \d+ px/.test(d.form.values.pixels) && !d.form.hidden.includes('pixels'), d.form.values.pixels);
  d = top(await order(page, 'fill', { id: d.id, key: type, value: 'svg' }));
  check('what does not apply is hidden', d.form.hidden.includes('pixels'), d.form.hidden.join());
  await order(page, 'close', { id: d.id });
  await gone(page, 'the export');

  current = 'questions: ';
  let answer = page.evaluate(() => window.MatUi.confirm('Wirklich?', { ok: 'Löschen', danger: true, title: 'Löschen?' }));
  d = await open(page, 'a question');
  check('one that loses something', d.title === 'Löschen?' && d.form.fields[0].label === 'Wirklich?' && d.buttons.map(b => b.key + b.look).join() === 'okdanger,cancelnull', JSON.stringify(d.buttons));
  await page.evaluate(() => window.MatUi.toast('Geht nicht.', { tone: 'danger' }));
  check('what went wrong stands in it', top(await until(page, now => top(now).problem, 'the problem')).problem === 'Geht nicht.');
  await order(page, 'press', { id: d.id, key: 'ok' });
  check('yes', (await answer) === true);
  answer = page.evaluate(() => window.MatUi.confirm('Wirklich?'));
  d = await open(page, 'another one');
  await order(page, 'close', { id: d.id });
  check('its cross is a no', (await answer) === false);

  current = 'a template: ';
  await page.evaluate(() => window.DtDesigner.templates.list().then(list => { window.DtDesigner.panels.open('templates'); window.DtDesigner.templates.dialog(list[0]); }));
  d = await open(page, 'the template');
  const sheet = field(d, 'picture');
  check('three ways out', d.buttons.map(b => b.key).join() === 'add,replace,cancel');
  check('the picture of it', sheet && /^sheet:\d+$/.test(d.form.values[sheet.key]), JSON.stringify(d.form.values));
  await order(page, 'close', { id: d.id });
  await gone(page, 'the template');

  current = 'pictures: ';
  await page.evaluate(() => { window.__picked = undefined; window.DtMedia.pick({ title: 'Bild wählen', allowNone: true, current: 'flag-de' }, key => { window.__picked = key; }); });
  d = await until(page, now => now.dialogs.length && top(now).head && top(now).head[0].options.some(o => o.value === 'cat-demo'), 'the pictures with the catalogue').then(top);
  check('tabs, search, button', d.head.map(b => b.kind).join() === 'chips,search,button' && d.drops === true && d.form === null);
  check('no picture stands apart', d.buttons.find(b => b.key === 'none').aside === true);
  await order(page, 'fill', { id: d.id, key: 'tab', value: 'flags' });
  const tiles = now => (top(now).blocks || []).find(b => b.kind === 'tiles');
  let now = await until(page, s => tiles(s) && tiles(s).items.length > 20, 'the flags');
  check('the one that stands there now', tiles(now).items.filter(t => t.chosen).map(t => t.key).join() === 'flag-de');
  const small = await page.evaluate(n => window.__picture(n), tiles(now).items[0].picture);
  check('a picture of one', small && !small.mask && small.width > 40, JSON.stringify(small));
  await order(page, 'fill', { id: d.id, key: 'search', value: 'schweiz' });
  now = await until(page, s => tiles(s) && tiles(s).items.length < 5, 'the search');
  await order(page, 'fill', { id: d.id, key: 'search', value: 'gibtesnicht' });
  now = await until(page, s => !tiles(s) && top(s).status, 'nothing found');
  await order(page, 'fill', { id: d.id, key: 'search', value: '' });
  await order(page, 'fill', { id: d.id, key: 'tab', value: 'cat-demo' });
  now = await until(page, s => tiles(s) && tiles(s).items.length === 2, 'the catalogue');
  const blocks = top(now).blocks;
  check('its collections, filters and where it is from', blocks.map(b => b.kind + ':' + b.key).join() === 'chips:collection,list:orient,list:colour,hint:notice,hint:provider,tiles:tiles', blocks.map(b => b.kind + ':' + b.key).join());
  check('who took it, as links', tiles(now).items[0].links.map(l => l.text).join() === 'Foto: Anna Muster,Demo' && tiles(now).more === true, JSON.stringify(tiles(now).items[0]));
  await order(page, 'more', { id: d.id, key: 'tiles' });
  now = await until(page, s => tiles(s) && tiles(s).items.length === 4, 'more of them');
  await order(page, 'fill', { id: d.id, key: 'orient', value: 'square' });
  await until(page, s => tiles(s) && tiles(s).items.length === 2 && top(s).blocks[1].value === 'square', 'another format');
  await order(page, 'press', { id: d.id, key: 'none' });
  await gone(page, 'the pictures');
  check('no picture is an answer', (await page.evaluate(() => window.__picked)) === '');
  await page.evaluate(() => { window.__picked = undefined; window.DtMedia.pick({ tab: 'flags' }, key => { window.__picked = key; }); });
  now = await until(page, s => s.dialogs.length && tiles(s) && tiles(s).items.length > 20, 'the flags');
  await order(page, 'press', { id: top(now).id, key: 'tiles', item: 'flag-at' });
  await gone(page, 'the pictures');
  check('and one is', (await page.evaluate(() => window.__picked)) === 'flag-at');

  current = 'the menu: ';
  await page.evaluate(() => { const { app } = window.DtDesigner; app.addElement('rect', { x: 20, y: 20, w: 40, h: 25 }); });
  const at = await page.evaluate(() => { const r = document.querySelector('#dt-page [data-el-id]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.click(at[0], at[1], { button: 'right' });
  now = await until(page, s => s.menu, 'a menu');
  check('where the pointer is', Math.abs(now.menu.x - at[0]) < 2 && Math.abs(now.menu.y - at[1]) < 2, [now.menu.x, now.menu.y, at].join());
  check('the page draws none', (await seen(page)) === 0);
  check('with keys and what lies below', now.menu.items.some(i => i && i.shortcut) && now.menu.items.some(i => i && i.items && i.items.length), JSON.stringify(now.menu.items.slice(0, 3)));
  const copy = now.menu.items.findIndex(i => i && i.label === 'Duplizieren');
  now = await order(page, 'choose', { id: now.menu.id, at: [copy] });
  check('one is chosen', now.menu === null && (await page.evaluate(() => window.DtDesigner.app.elements().length)) === 2);
  await page.mouse.click(at[0], at[1], { button: 'right' });
  now = await until(page, s => s.menu, 'the menu again');
  now = await order(page, 'close', { id: now.menu.id });
  check('and closed', now.menu === null);
}

/** What only a design of a server has: who may see it, who made its pictures; and a name that is asked. */
async function shared(page, id) {
  current = 'sharing: ';
  const block = (d, key) => d.blocks.find(b => b.key === key);
  await cmd(page, "window.DtShare.open({ kind: 'design', id: D.app.id, name: 'Test' });");
  const ready = async (fits, name) => top(await until(page, now => now.dialogs.length && fits(top(now)), name));
  let d = await ready(x => block(x, 'owners') && block(x, 'audience'), 'who has access');
  check('the page does not draw it', (await seen(page)) === 0 && d.narrow === true);
  check('the owner has a row without a choice', block(d, 'owners').people.length === 1 && block(d, 'owners').people[0].text && !block(d, 'owners').people[0].options, JSON.stringify(block(d, 'owners')));
  await order(page, 'fill', { id: d.id, key: 'search', value: 'betrachter', moving: true });
  d = await ready(x => block(x, 'found') && block(x, 'found').people.length, 'somebody is found');
  const who = block(d, 'found').people[0];
  check('with letters, a colour and an address', who.initials.length === 2 && /^#[0-9a-f]{6}$/.test(who.colour) && /viewer@/.test(who.detail), JSON.stringify(who));
  d = top(await order(page, 'press', { id: d.id, key: 'search', part: 'enter' }));
  check('Enter takes the first one', block(d, 'chosen').people[0].key === who.key && block(d, 'search').value === '' && !block(d, 'found'), JSON.stringify(block(d, 'chosen')));
  await order(page, 'fill', { id: d.id, key: 'perm', value: 'edit' });
  await order(page, 'press', { id: d.id, key: 'share' });
  d = await ready(x => block(x, 'other'), 'it is shared');
  const row = block(d, 'other').people[0];
  check('and has a choice and a button in the row', row.value === 'edit' && row.options.length === 2 && row.buttons[0].key === 'remove', JSON.stringify(row));
  await order(page, 'press', { id: d.id, key: 'other', item: row.key, part: 'remove' });
  await ready(x => !block(x, 'other'), 'and is not any more');
  await order(page, 'fill', { id: d.id, key: 'audience', value: 'signedin' });
  d = await ready(x => block(x, 'url') && block(x, 'expires'), 'a link');
  check('the link has an address and words for when it was copied', /\/s\//.test(block(d, 'url').value) && block(d, 'url').done, JSON.stringify(block(d, 'url')));
  await order(page, 'fill', { id: d.id, key: 'expires', item: 'day', value: '2027-06-30' });
  d = await ready(x => block(x, 'expires').form.values.day === '2027-06-30', 'its last day');
  const there = await page.evaluate(async i => (await fetch('/api/share/design/' + i)).json(), id);
  check('the server knows it', /2027-06-30|2027-07-01/.test(JSON.stringify(there.link)), JSON.stringify(there.link));
  await order(page, 'fill', { id: d.id, key: 'audience', value: 'none' });
  await ready(x => !block(x, 'url'), 'no link');
  await order(page, 'press', { id: d.id, key: 'done' });
  await gone(page, 'sharing');

  await page.route(/\/credits$/, route => route.fulfill({ json: { items: [{ key: 'a', name: 'hafen', title: 'Hafen', author: 'Anna Muster', authorUrl: 'javascript:alert(1)', catalogName: 'Demo', catalogUrl: 'https://example.com/', licence: { name: 'CC0', url: null }, sourceUrl: null }] } }));
  await cmd(page, 'D.credits.open();');
  d = await open(page, 'the credits');
  check('only a real address is a link', JSON.stringify(block(d, 'credits').people[0].parts.map(p => p.link)) === '[null,"catalog",null]', JSON.stringify(block(d, 'credits')));
  check('the program has the words to copy', /Hafen/.test((d.buttons.find(b => b.copy) || {}).copy));
  await order(page, 'close', { id: d.id });
  await gone(page, 'the credits');

  await cmd(page, "D.pages.renameDialog(0);");
  d = await open(page, 'a name');
  await order(page, 'fill', { id: d.id, key: field(d, 'text').key, value: 'Titelblatt' });
  await order(page, 'press', { id: d.id, key: 'ok' });
  await gone(page, 'a name');
  check('a name that is asked arrives', (await page.evaluate(() => window.DtDesigner.app.doc.pages[0].name)) === 'Titelblatt');
}

async function printed(page, id) {
  current = 'a print: ';
  await page.goto(`${base}/Designs/${id}/Print`);
  await page.evaluate(i => sessionStorage.setItem('dt-adhoc-abc', JSON.stringify({ designId: i, values: {}, copies: 1, mode: 'single', format: 'print', dpi: 300 })), id);
  await page.goto(`${base}/Outputs/Run?design=${id}&adhoc=abc&from=editor`);
  let now = await until(page, s => s.state === 'ready' || s.state === 'error', 'the sheets', 'print');
  check('ready', now.state === 'ready' && now.progress === null && now.meta && now.status, JSON.stringify(now).slice(0, 300));
  check('the page has no bar', (await page.evaluate(() => document.querySelector('.dt-run__bar').getClientRects().length)) === 0);
  check('what can be made of it', now.buttons.map(b => b.key).join() === 'print,pdf' && now.buttons[0].main, JSON.stringify(now.buttons));
  await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await order(page, 'press', { key: 'print' }, 'print');
  check('it is printed', await page.waitForFunction(() => window.__printed, null, { timeout: 4000 }).then(() => true, () => false));
}

async function english(page) {
  current = 'english: ';
  const words = [];
  const take = d => {
    words.push(d.title, d.status, ...d.buttons.map(b => b.text));
    ((d.form && d.form.fields) || []).forEach(f => { words.push(f.label, f.placeholder, ...(f.options || []).flatMap(o => [o.text, o.group]), ...(f.groups || []).flatMap(g => [g.text, ...g.rows.flatMap(r => [r.text, r.keys])])); });
    Object.values((d.form && d.form.values) || {}).forEach(v => { if (typeof v === 'string') { words.push(v); } });
    [...(d.head || []), ...(d.blocks || [])].forEach(b => words.push(b.title, b.text, ...(b.options || []).map(o => o.text), ...(b.parts || []).map(p => p.text), ...(b.people || []).map(p => p.text)));
  };
  for (const work of ['D.file.resizeDialog();', 'D.file.newDesignDialog();', 'D.file.downloadDialog();', 'D.shortcuts.dialog();', "window.DtMedia.pick({ allowNone: true }, function () {});", "window.DtShare.open({ kind: 'design', id: D.app.id, name: 'Test' });", 'D.credits.open();', 'D.pages.renameDialog(0);']) {
    await cmd(page, work);
    let d = await open(page, work);
    if (/DtShare/.test(work)) { d = top(await until(page, now => top(now).blocks.some(b => b.key === 'audience'), 'who has access')); }
    take(d);
    await order(page, 'close', { id: d.id });
    await gone(page, work);
  }
  await page.mouse.click(300, 300, { button: 'right' });
  const now = await until(page, s => s.menu, 'a menu');
  now.menu.items.filter(Boolean).forEach(i => words.push(i.label, i.reason, i.shortcut));
  const left = [...new Set(words.filter(w => w && /[äöüßÄÖÜ„]|\b(Seite|Seiten|Bild|Bilder|Größe|Strg|Entf|Vorlage|wählen|löschen|nach|und|oder|mit|Abbrechen|Hochformat|Querformat)\b/.test(w)))];
  check('no German word is left', words.length > 200 && !left.length, left.slice(0, 12).join(' | ') + ' (' + words.length + ' texts)');
}

/** Without a program: the same dialogs, drawn by the page. */
async function browserOnly(page) {
  current = 'in a browser: ';
  check('no program', await page.evaluate(() => !window.DtHost && !window.DtDesigner.dialogs));
  await cmd(page, "D.file.downloadDialog();");
  await page.waitForSelector('dialog[open] [data-value="go"]');
  check('the dialog is that of the page', (await seen(page)) > 0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.DtMedia.pick({ tab: 'flags' }, () => {}); });
  await page.waitForSelector('.dt-media__tile:visible');
  check('and so is the browser of the pictures', true);
  await page.keyboard.press('Escape');
}

const DEMO = {
  '/api/catalogs': [{ id: 'demo', name: 'Demo', kinds: ['photo'], caps: { browse: true, search: true, collections: true, filters: true, colour: true }, local: false, external: true, hasPictures: true, linkedCredit: true, notice: 'Fotos von anderen.', provider: { text: 'Fotos von Demo', url: 'https://example.com/' } }],
  '/api/catalogs/demo/collections': [{ id: 'a', name: 'Natur' }, { id: 'b', name: 'Stadt' }],
};
async function catalogue(context) {
  await context.route(/\/api\/catalogs/, route => {
    const at = new URL(route.request().url());
    if (at.pathname.endsWith('/search')) {
      const page = Number(at.searchParams.get('page'));
      const items = [1, 2].map(i => ({ id: `p${page}-${i}`, kind: 'photo', title: `Foto ${page}.${i}`, thumb: '/media/flag-de', author: 'Anna Muster', authorUrl: 'https://example.com/anna', sourceUrl: 'https://example.com/p', licence: null }));
      return route.fulfill({ json: { page, perPage: 30, total: 4, hasMore: page < 2, items } });
    }
    return route.fulfill({ json: DEMO[at.pathname] || [] });
  });
}

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const context = await newContext(browser, { viewport: { width: 1100, height: 900 } });
  const page = await context.newPage();
  watch(page, 'browser');
  if (!await login(page, accounts.designer)) { throw new Error('Anmeldung des Gestalters fehlgeschlagen.'); }
  const storageState = await context.storageState();
  const make = async () => (await E.createDesign(page, postJson, { preset: 'a5-portrait' })).id;
  const run = async (where, id, work) => { try { await E.openDesigner(where, base, id); await work(where, id); } catch (err) { check('ran to the end', false, String(err && err.stack || err).slice(0, 600)); } };
  const ids = [await make(), await make(), await make()];
  const windowOf = async language => {
    const c = await newContext(browser, { viewport: { width: 1100, height: 900 }, storageState });
    await c.addInitScript(program, language);
    await catalogue(c);
    if (language === 'en') {
      // the page of a program has the English texts; this browser gets them the same way
      await c.route(/\/Designs\/\d+\/Designer/, async route => {
        const answer = await route.fetch();
        const html = (await answer.text()).replace(/(<script src="\/js\/dt-text\.js[^>]*><\/script>)/, '$1<script src="/js/dt-text.en.js"></script><script src="/js/dt-text.program.js"></script>');
        await route.fulfill({ response: answer, body: html });
      });
    }
    const p = await c.newPage();
    watch(p, language);
    return p;
  };
  await run(page, ids[0], browserOnly);
  const first = await windowOf('de');
  await run(first, ids[1], german);
  try { await shared(first, ids[1]); } catch (err) { check('ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
  try { await printed(first, ids[1]); } catch (err) { check('ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
  await run(await windowOf('en'), ids[2], english);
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
