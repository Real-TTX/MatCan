// Checks the templates (docs/PLAN-CANVA.md section 1 item 3 and section 5, docs/PLAN-TEMPLATES.md section 2): the gallery "Vorlagen" (one tile per FAMILY, columns and heights, occasions as one row
// of chips, the dialog "Filter", the search with its ranking, the address keeps the state, paging, a phone), the swatches of a family and the dialog "Vorlage ansehen" (all pages, switching variants),
// "Vorlage verwenden" (a copy opens in the designer, the template stays; every member), "Bearbeiten" (the templates are the platform's own: only an administrator), the start page row,
// "Mehr Formate" of the create dialog, a folded card in the editor (fold line and margin guides, never in the drawing), the panel Vorlagen with its filters, the tab Deko of the media
// browser, and that EVERY page of EVERY template draws without an engine warning. The copies the check makes are deleted again at the end.
//
//   cd tests/e2e && npm install
//   node templates-check.js [base url, default http://localhost:3043] [--out folder]
const lib = require('./lib.js');
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson } = lib(args, { ignoreUrl: /\/api\/designs\/\d+/ });
const outIndex = args.indexOf('--out');
const outDir = outIndex >= 0 ? path.resolve(args[outIndex + 1]) : path.join(os.tmpdir(), 'matcan-templates-check');
fs.mkdirSync(outDir, { recursive: true });

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); };

(async () => {
  const browser = await launch();
  const accounts = await ensureAccounts(browser);
  const created = [];
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, name) }).catch(() => { });

  const ctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watch(page, 'designer');
  check('the designer signs in', await login(page, accounts.designer));
  const settle = (p) => (p || page).waitForFunction(() => document.querySelectorAll('[data-dt-preview]:not([hidden]):not(.is-ready):not(.is-failed)').length === 0, null, { timeout: 40000 }).catch(() => { });
  // only what is on the screen (the pictures are drawn lazily)
  const settleSeen = (p) => (p || page).waitForFunction(() => Array.from(document.querySelectorAll('[data-dt-preview]:not(.is-ready):not(.is-failed)')).every(e => { const r = e.getBoundingClientRect(); return !r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth; }), null, { timeout: 40000 }).catch(() => { });
  const ready = (p) => (p || page).waitForFunction(() => { const g = document.querySelector('[data-gallery]'); return g && g.getAttribute('data-state') === 'ready'; }, null, { timeout: 20000 });
  const api = (p, url) => p.evaluate(async u => (await fetch(u)).json(), url);
  const titles = (p) => (p || page).$$eval('.dt-tg .dt-tg__name', els => els.map(e => e.textContent.trim()));
  const search = async q => { await Promise.all([page.waitForResponse(r => /\/api\/templates\/gallery/.test(r.url()) && new URL(r.url()).searchParams.get('q') === q), page.fill('[data-gallery-search]', q)]); await ready(); };
  // a format is chosen in the dialog "Filter"
  const chooseFormat = async value => { await page.click('[data-gallery-filter]'); await page.waitForSelector('#gallery-filter[open]'); await page.selectOption('[data-gallery-format]', value); await page.click('#gallery-filter button[type=submit]'); await page.waitForSelector('#gallery-filter[open]', { state: 'detached' }).catch(() => { }); await ready(); };

  // ------------------------------------------------------------------------------------------------ the gallery
  const everything = await api(page, '/api/templates/gallery?take=60');
  const familyCount = everything.total;
  await page.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await ready();
  const box = (sel, p) => (p || page).evaluate(s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().toJSON() : null; }, sel);
  // the layout: the tiles start high and stand in enough columns; the pictures of a row have the same height
  const layout = p => p.evaluate(() => { const t = Array.from(document.querySelectorAll('.dt-tg')).map(e => ({ y: Math.round(e.getBoundingClientRect().top), pic: Math.round(e.querySelector('.dt-tg__pic').getBoundingClientRect().height) })); const row = t.filter(x => x.y === t[0].y); return { y: t[0].y, columns: row.length, even: row.every(x => Math.abs(x.pic - row[0].pic) <= 1), sideways: document.documentElement.scrollWidth - innerWidth }; });
  const wide = {};
  for (const [w, h] of [[1920, 1080], [1024, 768], [1440, 900]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150); wide[w] = await layout(page); }
  check('the first tiles start at y <= 300 at 1440 x 900, in 5 columns; 3 at 1024, 6 or 7 at 1920; the pictures of a row are equally high and nothing scrolls sideways', wide[1440].y <= 300 && wide[1440].columns === 5 && wide[1024].columns >= 3 && [6, 7].includes(wide[1920].columns) && Object.values(wide).every(l => l.even && l.sideways <= 0), JSON.stringify(wide));
  // The thumbnails are drawn lazily (when they come into view): scroll through the first page once. The next page loads by itself on the way, so the tiles are counted now.
  const firstTiles = await api(page, '/api/templates/gallery?take=24');
  const tileCount = firstTiles.families.length;
  check('the gallery shows one tile per family (' + familyCount + ')', (await page.$$('.dt-tg')).length >= tileCount && tileCount === 24 && familyCount >= 100 && (await page.$$eval('.dt-tg', t => t.slice(0, 24).map(x => x.getAttribute('data-family')).join())) === firstTiles.families.map(f => f.key).join(), `${tileCount} of ${familyCount}`);
  for (let i = 0; i < tileCount; i++) { await page.locator('.dt-tg .dt-designthumb').nth(i).scrollIntoViewIfNeeded().catch(() => { }); await page.waitForTimeout(120); }
  await settleSeen();
  const occasions = await page.$$eval('[data-gallery-occasions] .dt-chip', els => els.map(e => e.getAttribute('data-occasion') + ':' + e.getAttribute('data-count')));
  check('the occasions are chips, "Alle" first (Geburtstag, Feste & Events, Business, Handel & Preise, Social Media)', occasions[0] === ':' + familyCount && ['Geburtstag', 'Feste & Events', 'Business', 'Handel & Preise', 'Social Media'].every(o => occasions.some(x => x.startsWith(o + ':'))), occasions.join(' | '));
  const strip = await page.evaluate(() => ({ rows: new Set(Array.from(document.querySelectorAll('[data-gallery-occasions] .dt-chip')).map(c => Math.round(c.getBoundingClientRect().top))).size, next: document.querySelector('[data-gallery-strip]').classList.contains('has-next'), arrow: getComputedStyle(document.querySelector('.dt-gallery__arrow--next')).display }));
  check('the occasions are ONE row; where there is more it fades and offers an arrow', strip.rows === 1 && strip.next && strip.arrow !== 'none', JSON.stringify(strip));
  await page.click('.dt-gallery__arrow--next');
  await page.waitForFunction(() => document.querySelector('[data-gallery-strip]').classList.contains('has-prev'));
  check('the arrow scrolls the row, then there is one back', await page.isVisible('.dt-gallery__arrow--prev'));
  const headings = await page.$$eval('.dt-gallery__title', els => els.map(e => e.textContent.trim()));
  check('without a filter the tiles are grouped under the occasions in the order of the list', headings.length >= 3 && headings.indexOf('Geburtstag') < headings.indexOf('Hochzeit') && headings.indexOf('Hochzeit') < headings.indexOf('Kinder & Familie'), headings.join(' | '));
  const thumbs = await page.evaluate(n => Array.from(document.querySelectorAll('.dt-tg .dt-designthumb')).slice(0, n).map(t => ({ ok: !!t.querySelector('svg:not(.mat-icon), img'), failed: t.classList.contains('is-failed') })), tileCount);
  check('every tile has a thumbnail (a saved picture or one drawn by the engine), none failed', thumbs.length === tileCount && thumbs.every(t => t.ok && !t.failed), JSON.stringify(thumbs));
  const allNames = (await api(page, '/api/templates')).map(x => x.name);
  check('the nine templates of the first plans and the demo are still there, and the library has at least 330 templates in at least 100 families', ['Käsetheke', 'Obst & Gemüse – Preisschild', 'Regaletikett mit EAN', 'Glasetikett – Marmelade & Honig', 'Visitenkarte modern (2 Seiten)', 'Flyer A5 – Wochenangebot', 'Poster A3 – Hoffest', 'Instagram-Beitrag – SALE', 'Instagram-Story – Neu im Laden', 'Grußkarte A6 quer (2 Seiten)'].every(n => allNames.some(x => x.includes(n))) && allNames.length >= 330 && familyCount >= 100, allNames.length + ' templates, ' + familyCount + ' families');
  await page.evaluate(() => document.querySelector('.mat-main').scrollTo(0, 0));
  const tileButtons = await page.evaluate(() => { const all = Array.from(document.querySelectorAll('.dt-tg')); return { all: all.length, open: all.filter(t => t.querySelector('a.dt-tg__open[data-preview-template]')).length, use: all.filter(t => t.querySelector('[data-use-template]')).length, seen: all.filter(t => getComputedStyle(t.querySelector('[data-use-template]')).opacity !== '0').length, menus: all.filter(t => t.querySelector('[data-tile-menu]')).length }; });
  check('a tile is a picture: the whole tile opens the preview, "Verwenden" is not shown at rest, a member has no menu (the templates belong to the platform)', tileButtons.open === tileButtons.all && tileButtons.use === tileButtons.all && tileButtons.seen === 0 && tileButtons.menus === 0, JSON.stringify(tileButtons));
  await page.locator('.dt-tg').nth(1).hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('.dt-tg')[1].querySelector('[data-use-template]')).opacity === '1');
  const useBox = await page.evaluate(() => { const t = document.querySelectorAll('.dt-tg')[1]; const p = t.querySelector('.dt-tg__pic').getBoundingClientRect(); const u = t.querySelector('[data-use-template]').getBoundingClientRect(); return u.top > p.top && u.bottom < p.bottom && u.left > p.left && u.right < p.right; });
  check('a mouse over the tile brings "Verwenden" onto the picture', useBox);
  await page.mouse.move(5, 5);
  await page.locator('.dt-tg').nth(0).locator('.dt-tg__open').focus();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  check('the keyboard reaches "Verwenden" after the picture, and it is visible then', await page.evaluate(() => { const a = document.activeElement; return a.matches('.dt-tg [data-use-template]') && getComputedStyle(a).opacity === '1'; }));
  check('the bar: the search left, one button "Filter" right, no select in it', await page.evaluate(() => { const b = document.querySelector('.dt-gallery__bar .mat-toolbar'); const s = b.querySelector('[data-gallery-search]').getBoundingClientRect(); const f = b.querySelector('[data-gallery-filter]').getBoundingClientRect(); return !b.querySelector('select') && s.right < f.left && f.right > b.getBoundingClientRect().right - 24; }));
  await page.click('[data-gallery-filter]');
  await page.waitForSelector('#gallery-filter[open]');
  check('the dialog "Filter" stands in the middle of the window; its formats have groups and counts', (await page.$$eval('[data-gallery-format] optgroup', g => g.length)) >= 3 && /\(\d+\)/.test(await page.$eval('[data-gallery-format] option:nth-child(2)', o => o.textContent)) && Math.abs((await box('#gallery-filter')).y + (await box('#gallery-filter')).height / 2 - 450) < 30);
  await shot(page, 'templates-filter-1440.png');
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 5);
  await shot(page, 'templates-gallery-1440.png');
  const foot = await page.$$eval('[data-gallery-actions] a', a => a.map(x => x.getAttribute('href') + ' ' + x.textContent.trim()));
  check('below the list: "Design erstellen" and "Meine Projekte" (/Projekte)', foot.join('|') === '/Designs/Create Design erstellen|/Projekte Meine Projekte', foot.join('|'));

  // what a tile shows: the page and nothing beside it, of a folded card the front (the right or the lower half) with a fold edge; the name of the picture for a screen reader
  const drawnTiles = await page.evaluate(async n => {
    const all = new Map((await (await fetch('/api/templates')).json()).map(t => [String(t.id), t]));
    return Array.from(document.querySelectorAll('.dt-tg')).slice(0, n).filter(e => e.querySelector('.dt-designthumb > svg[data-dt-engine]')).map(e => {
      const t = all.get(e.getAttribute('data-template'));
      const svg = e.querySelector('.dt-designthumb > svg');
      const v = svg.getAttribute('viewBox').split(' ').map(Number);
      const front = { vertical: [t.width / 2, 0, t.width / 2, t.height], horizontal: [0, t.height / 2, t.width, t.height / 2] }[t.fold] || [0, 0, t.width, t.height];
      const edge = svg.querySelector('[data-dt-foldedge]');
      const frame = e.querySelector('.dt-tg__thumb').getBoundingClientRect();
      const pic = e.querySelector('.dt-tg__pic').getBoundingClientRect();
      return { name: t.name, fold: t.fold, area: v.every((x, i) => Math.abs(x - front[i]) < 0.01), clipped: !svg.querySelector(':scope > [data-el-id]') && !!svg.querySelector(':scope > g[clip-path] [data-el-id]'), edge: edge ? edge.getAttribute('data-dt-foldedge') : null, ratio: Math.abs(frame.width / frame.height - front[2] / front[3]) < 0.03, inside: frame.top >= pic.top && frame.bottom <= pic.bottom && frame.left >= pic.left && frame.right <= pic.right };
    });
  }, tileCount);
  check('every drawn tile is cut at the edge of the page (a shape that sticks out is not drawn beside it)', drawnTiles.length >= 10 && drawnTiles.every(t => t.clipped), JSON.stringify(drawnTiles.filter(t => !t.clipped)));
  check('a folded card shows only its front with a fold edge, a flat design the whole page without one', drawnTiles.some(t => t.edge === 'left') && drawnTiles.every(t => t.area && t.edge === ({ vertical: 'left', horizontal: 'top' }[t.fold] || null)), JSON.stringify(drawnTiles.filter(t => !t.area || t.fold !== 'none')));
  check('the picture has the proportions of the page and lies whole on its square', drawnTiles.every(t => t.ratio && t.inside), JSON.stringify(drawnTiles.filter(t => !t.ratio || !t.inside)));
  const mediaNames = await page.$$eval('.dt-tg .dt-tg__open', m => m.map(x => [x.getAttribute('aria-label'), x.closest('.dt-tg').querySelector('.dt-tg__name').textContent.trim()]));
  check('the picture of a tile says which template it opens', mediaNames.every(([label, title]) => label === `Vorlage „${title}“ ansehen`), JSON.stringify(mediaNames.slice(0, 3)));

  // the search: one list, the best first; names, tags (not in the description), umlauts folded, plural, a typo; the address keeps it
  await search('supermarkt');
  check('the search finds a template by a TAG ("supermarkt" is a tag of the Regaletikett)', (await titles()).includes('Regaletikett') && (await titles()).length >= 3 && (await titles()).length <= 6 && /[?&]q=supermarkt/.test(page.url()), (await titles()).join('|') + ' ' + page.url());
  await search('grusskarte');
  check('the search folds umlauts ("grusskarte" finds Grußkarte)', (await titles())[0].includes('Grußkarte'), (await titles()).join('|'));
  const firstHits = [];
  for (const [q, wanted] of [['Speisekarten', /Speisekarte/], ['Gutscheine', /Gutschein/], ['Visitenkarten', /Visitenkarte/], ['Preisschilder', /Preisschild/], ['Weihnachtskarte', /Weihnachtskarte/], ['Geburstag', /Geburtstag/], ['Einladug', /Einladung/]]) { await search(q); const t = await titles(); firstHits.push({ q, first: t[0], ok: wanted.test(t[0] || '') }); }
  check('the first hit is the thing that was asked for (plural, a typo)', firstHits.every(h => h.ok), JSON.stringify(firstHits));
  await search('Hochzeitskarte');
  check('a search gives ONE list without headings, wedding cards for "Hochzeitskarte"', (await page.$$('.dt-gallery__title')).length === 0 && (await page.$$('.dt-gallery__section')).length === 1 && (await titles()).slice(0, 5).every(t => /Hochzeit/.test(t)), (await titles()).join(' | '));
  await settleSeen();
  await shot(page, 'templates-search-1440.png');
  await search('gibt-es-nicht-xyz');
  await page.waitForSelector('[data-templates-empty]:not([hidden])');
  check('a search without a hit shows "Nichts gefunden" with a way back', /Nichts gefunden/.test(await page.textContent('[data-templates-empty]')) && await page.isVisible('[data-templates-empty] [data-gallery-reset]') && (await page.$$('.dt-tg')).length === 0 && !(await page.isVisible('[data-templates-none]')));
  await page.click('[data-templates-empty] [data-gallery-reset]');
  await page.waitForFunction(n => document.querySelectorAll('.dt-tg').length >= n, tileCount);
  check('"Zurücksetzen" brings everything back and clears the address', !/[?&](q|occasion|format)=/.test(page.url()) && (await page.inputValue('[data-gallery-search]')) === '');
  const timings = await page.evaluate(async () => { const t = []; for (let i = 0; i < 9; i++) { const s = performance.now(); await (await fetch('/api/templates/gallery?take=24&q=' + ['Hochzeitskarte', 'Einladung Kindergeburtstag', 'Flyer'][i % 3])).text(); t.push(performance.now() - s); } return t.sort((a, b) => a - b).map(Math.round); });
  check('the answer of a search is quick (median ' + timings[4] + ' ms)', timings[4] < 400, timings.join(' '));

  // occasion and format
  await page.click('[data-gallery-occasions] [data-occasion="Social Media"]');
  await ready();
  const social = await titles();
  check('the chip "Social Media" keeps its nine families, no headings, the address says so', social.length === 9 && social.every(t => /^(Instagram|Facebook)/.test(t)) && (await page.$$('.dt-gallery__title')).length === 0 && /occasion=Social\+Media|occasion=Social%20Media/.test(page.url()), social.join(' | ') + ' ' + page.url());
  const pressed = await page.evaluate(() => { const c = document.querySelector('[data-occasion="Social Media"]'); const r = c.getBoundingClientRect(); const s = c.parentElement.getBoundingClientRect(); return { pressed: c.getAttribute('aria-pressed'), inView: r.left >= s.left - 1 && r.right <= s.right + 1 }; });
  check('the pressed chip says so (aria-pressed) and is scrolled into view', pressed.pressed === 'true' && pressed.inView, JSON.stringify(pressed));
  await chooseFormat('instagram-story');
  check('the format "Instagram-Story" (dialog "Filter") narrows it to the three story families', (await titles()).length === 3 && (await titles()).every(t => t.includes('Story')), (await titles()).join('|'));
  check('an active format is a chip below the bar and counted on the button', /Format: Instagram-Story/.test(await page.textContent('[data-gallery-active]')) && (await page.textContent('[data-gallery-filters]')).trim() === '1' && /format=instagram-story/.test(page.url()));
  await page.click('[data-filter-remove="format"]');
  await page.waitForFunction(() => document.querySelectorAll('.dt-tg').length === 9);
  check('the x of the chip takes the format away, the occasion stays', !(await page.isVisible('[data-gallery-active]')) && !/format=/.test(page.url()) && /occasion=/.test(page.url()));
  // with a format chosen a tile shows and opens the first variant OF THAT FORMAT, not the first of the family
  const byFormat = async format => {
    await page.goto(base + '/Templates?format=' + format, { waitUntil: 'networkidle' });
    await ready();
    return page.evaluate(async () => {
      const all = new Map((await (await fetch('/api/templates')).json()).map(t => [String(t.id), t]));
      return Array.from(document.querySelectorAll('.dt-tg')).map(e => {
        const dots = Array.from(e.querySelectorAll('.dt-tg__swatch')).map(d => all.get(d.getAttribute('data-variant-id')));
        const t = all.get(e.getAttribute('data-template'));
        return { family: t.family, shown: t.format, used: all.get(e.querySelector('[data-use-template]').getAttribute('data-use-template')).format, line: e.querySelector('.dt-tg__format').textContent.trim(), formatName: t.formatName, later: dots.length > 1 && dots[0].format !== t.format, among: !dots.length || dots.some(d => d.id === t.id) };
      });
    });
  };
  const posters = await byFormat('poster-a3-portrait');
  check('the filter "Poster A3" shows and opens the Poster A3 of every family, also where it is not the first variant; the line below names it, its swatch is among the shown ones', posters.length >= 5 && posters.some(p => p.later) && posters.every(p => p.shown === 'poster-a3-portrait' && p.used === p.shown && p.among && p.line === p.formatName), JSON.stringify(posters.filter(p => p.shown !== 'poster-a3-portrait' || !p.among || p.line !== p.formatName)));
  await page.locator('.dt-tg').nth(posters.findIndex(p => p.later)).locator('.dt-tg__open').click();
  await page.waitForSelector('dialog.dt-tpv[open]');
  const openedPoster = await page.getAttribute('dialog.dt-tpv', 'data-template');
  check('a click on such a tile opens the Poster A3 in the dialog', (await api(page, '/api/templates')).find(t => String(t.id) === openedPoster).format === 'poster-a3-portrait', openedPoster);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dt-tpv', { state: 'detached' });
  await page.goto(base + '/Templates?occasion=' + encodeURIComponent('Social Media') + '&format=instagram-story', { waitUntil: 'networkidle' });
  await ready();
  const formatCounts = await page.$$eval('[data-gallery-format] option', o => o.map(x => x.value + ':' + x.textContent));
  check('the formats are counted with the occasion applied (only the formats of Social Media are listed)', formatCounts.every(f => /^(:Alle Formate|instagram-|facebook-)/.test(f)), formatCounts.join(' | '));
  const storyChips = await page.$$eval('[data-gallery-occasions] .dt-chip', c => c.map(x => x.getAttribute('data-occasion')));
  check('(the story formats are Social Media and a few party stories: the chips of the other occasions are gone)', storyChips.includes('Social Media') && storyChips.length < occasions.length - 1, storyChips.join('|'));
  await page.goto(base + '/Templates?occasion=Business&format=instagram-story', { waitUntil: 'networkidle' });
  await ready();
  check('a deep link to a combination without a hit shows the empty state; the occasion and the format of the address are still named', await page.isVisible('[data-templates-empty]') && (await page.getAttribute('[data-occasion="Business"]', 'aria-pressed')) === 'true' && await page.isVisible('[data-filter-remove="format"]'));
  await page.goto(base + '/Templates?occasion=' + encodeURIComponent('Handel & Preise') + '&format=shelf-strip&q=etikett', { waitUntil: 'networkidle' });
  await ready();
  check('a deep link applies occasion, format and search (Regaletikett)', (await titles()).join('|') === 'Regaletikett' && (await page.inputValue('[data-gallery-search]')) === 'etikett' && (await page.inputValue('[data-gallery-format]')) === 'shelf-strip' && (await page.getAttribute('[data-occasion="Handel & Preise"]', 'aria-pressed')) === 'true', (await titles()).join('|'));

  // paging: the page asks for 24 families; here a request for 4 stands in for a long library (IntersectionObserver + "Mehr laden")
  await page.route('**/api/templates/gallery*', route => { const u = new URL(route.request().url()); u.searchParams.set('take', '4'); route.continue({ url: u.toString() }); });
  await page.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await ready();
  // a short first page may fill itself (the end of the list is in view and scrolls in by itself): the pages are multiples of 4
  const firstPage = (await page.$$('.dt-tg')).length;
  check('the first page holds whole pages of 4 families and "Mehr laden" is offered while there are more', firstPage >= 4 && firstPage % 4 === 0 && firstPage < familyCount && await page.isVisible('[data-gallery-more]') && Number(await page.getAttribute('[data-gallery]', 'data-count')) === firstPage, String(firstPage));
  await page.click('[data-gallery-load]');
  await page.waitForFunction(n => document.querySelectorAll('.dt-tg').length > n, firstPage);
  await page.locator('[data-gallery-more]').scrollIntoViewIfNeeded().catch(() => { });
  await page.waitForFunction(n => document.querySelectorAll('.dt-tg').length >= n, Math.min(familyCount, 12), { timeout: 15000 }).catch(() => { });
  const allLoaded = await page.evaluate(() => new Set(Array.from(document.querySelectorAll('.dt-tg')).map(t => t.getAttribute('data-family'))).size === document.querySelectorAll('.dt-tg').length);
  check('"Mehr laden" adds the next families without a repeat, the end of the list scrolls in by itself', allLoaded && (await page.$$('.dt-tg')).length > firstPage);
  const stuck = await box('.dt-gallery__bar');
  check('the bar and the occasions stay in sight below the header bar while the list scrolls', Math.abs(stuck.top - 56) <= 1, JSON.stringify(stuck));
  await page.unroute('**/api/templates/gallery*');
  await page.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await ready();
  await page.evaluate(() => document.querySelector('.mat-main').scrollTo(0, 900));
  await page.click('[data-gallery-occasions] [data-occasion="Hochzeit"]');
  await ready();
  await page.waitForTimeout(100);
  const jumped = await page.evaluate(() => ({ bar: document.querySelector('.dt-gallery__bar').getBoundingClientRect().bottom, tile: document.querySelector('.dt-tg').getBoundingClientRect().top }));
  check('another occasion starts at the top of its list, right below the bar that stays', jumped.tile >= jumped.bar - 1 && jumped.tile - jumped.bar < 40, JSON.stringify(jumped));

  // ------------------------------------------------------------------------------------------------ variants: swatches and the preview dialog
  const wedding = await api(page, '/api/templates/gallery?take=24&occasion=Hochzeit');
  const big = wedding.families.find(f => f.variants.length > 5);
  const bigTile = page.locator(`.dt-tg[data-family="${big.key}"]`);
  check('a family of many variants (' + big.variants.length + ') shows four swatches and "+' + (big.variants.length - 4) + '" beside the format, nothing over the picture', (await bigTile.locator('.dt-tg__swatch').count()) === 4 && (await bigTile.locator('.dt-tg__more').textContent()) === '+' + (big.variants.length - 4) && (await bigTile.locator('.dt-tg__pic .dt-tg__more, .dt-tg__pic .mat-badge').count()) === 0);
  const colours = await page.evaluate(() => Array.from(document.querySelectorAll('.dt-tg')).map(t => Array.from(t.querySelectorAll('.dt-tg__swatch')).map(s => getComputedStyle(s, '::after').backgroundColor)).filter(c => c.length > 1));
  check('the swatches are the colours of the variants: different ones in (nearly) every family', colours.length >= 8 && colours.filter(c => new Set(c).size >= Math.min(3, c.length)).length >= colours.length * 0.8, JSON.stringify(colours.filter(c => new Set(c).size < 3)));
  await page.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await ready();
  const three = firstTiles.families.find(f => f.variants.length === 3);
  const ids = three.variants.map(v => String(v.id));
  const tile = page.locator(`.dt-tg[data-family="${three.key}"]`);
  await settleSeen();
  check('a family of three variants shows three swatches, the first is the one of the picture', (await tile.locator('.dt-tg__swatch').count()) === 3 && (await tile.locator('.dt-tg__swatch.is-active').getAttribute('data-variant-id')) === ids[0] && (await tile.locator('.dt-tg__more').count()) === 0);
  check('the tile shows the first variant: its id is on the tile and on "Verwenden"', (await tile.getAttribute('data-template')) === ids[0] && (await tile.locator('[data-use-template]').getAttribute('data-use-template')) === ids[0]);
  const heightBefore = (await tile.boundingBox()).height;
  const shownVariant = () => tile.locator('.dt-tg__thumb:not(.is-waiting)').getAttribute('data-variant-id');
  await tile.locator('.dt-tg__swatch').nth(2).hover();
  await page.waitForFunction(([k, id]) => { const t = document.querySelector(`.dt-tg[data-family="${k}"]`); const f = t.querySelectorAll('.dt-tg__thumb:not(.is-waiting)'); return f.length === 1 && f[0].getAttribute('data-variant-id') === id; }, [three.key, ids[2]], { timeout: 15000 });
  check('a mouse on a swatch shows that variant (picture, id, format), the tile keeps its size', (await tile.getAttribute('data-template')) === ids[2] && (await tile.locator('.dt-tg__format').textContent()) === three.variants[2].formatName && (await tile.locator('[data-use-template]').getAttribute('data-use-template')) === ids[2] && Math.abs((await tile.boundingBox()).height - heightBefore) < 0.5);
  await tile.locator('.dt-tg__swatch').nth(1).click();
  await page.waitForFunction(([k, id]) => { const f = document.querySelectorAll(`.dt-tg[data-family="${k}"] .dt-tg__thumb:not(.is-waiting)`); return f.length === 1 && f[0].getAttribute('data-variant-id') === id; }, [three.key, ids[1]], { timeout: 15000 });
  check('a click on a swatch does the same and does not open the dialog', (await shownVariant()) === ids[1] && (await tile.locator('.dt-tg__swatch').nth(1).getAttribute('aria-pressed')) === 'true' && (await page.$$('dialog.dt-tpv')).length === 0);
  // a click on the NAME opens it as well: the whole tile is one target
  const nameBox = await tile.locator('.dt-tg__name').boundingBox();
  await page.mouse.click(nameBox.x + 20, nameBox.y + nameBox.height / 2);
  await page.waitForSelector('dialog.dt-tpv[open]');
  const dlg = page.locator('dialog.dt-tpv');
  check('a click on the name of the tile opens the dialog on the SHOWN variant, with the variants as a radio group', (await dlg.getAttribute('data-template')) === ids[1] && (await dlg.locator('[role=radio]').count()) === 3 && (await dlg.locator('[role=radio][aria-checked=true]').getAttribute('data-variant-id')) === ids[1]);
  await page.waitForFunction(() => document.querySelectorAll('dialog.dt-tpv .dt-tpv__page').length >= 1);
  await settleSeen();
  const pageCount = await dlg.locator('.dt-tpv__page').count();
  check('the dialog draws the first page of the variant (of ' + pageCount + '); several pages have captions', pageCount >= 1 && (await dlg.locator('.dt-tpv__page .dt-designthumb.is-ready svg').count()) >= 1 && (await dlg.locator('.dt-tpv__caption').count()) === (pageCount > 1 ? pageCount : 0));
  check('the variants are small pictures', (await dlg.locator('[role=radio] .dt-designthumb.is-ready svg, [role=radio] img').count()) === 3);
  const dlgBox = await box('dialog.dt-tpv');
  const look = await page.evaluate(() => { const r = s => document.querySelector('dialog.dt-tpv ' + s).getBoundingClientRect(); return { sheet: r('.dt-tpv__sheet').toJSON(), pages: r('.dt-tpv__pages').toJSON(), use: r('[data-use-template]').toJSON() }; });
  check('the picture is large and whole: it takes most of the dialog and is not cut, the button beside it is in sight', look.pages.width > dlgBox.width * 0.6 && look.sheet.top >= look.pages.top && look.sheet.bottom <= look.pages.bottom && look.sheet.width * look.sheet.height > 0.3 * look.pages.width * look.pages.height && look.use.bottom < dlgBox.bottom, JSON.stringify(look));
  await dlg.locator('[role=radio]').nth(0).click();
  await page.waitForFunction(first => document.querySelector('dialog.dt-tpv').getAttribute('data-template') === first, ids[0]);
  await settleSeen();
  check('a variant switches the pages, "Vorlage verwenden" follows and the dialog keeps its size', (await dlg.locator('[data-use-template]').getAttribute('data-use-template')) === ids[0] && (await dlg.locator('.dt-tpv__page .dt-designthumb svg').count()) >= 1 && (await box('dialog.dt-tpv')).height === dlgBox.height);
  await dlg.locator('[role=radio][aria-checked=true]').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(second => document.querySelector('dialog.dt-tpv').getAttribute('data-template') === second, ids[1]);
  check('the arrow keys switch the variant', (await dlg.locator('[role=radio][aria-checked=true]').getAttribute('data-variant-id')) === ids[1]);
  const metaText = await dlg.locator('.dt-tpv__meta').textContent();
  check('the dialog says the format, the size and how many pages', metaText.includes(three.variants[1].formatName) && /\d+\s×\s\d+/.test(metaText) && (pageCount === 1 || /Seiten/.test(metaText)) && (await dlg.locator('h2').textContent()) === three.name, metaText);
  await shot(page, 'templates-preview-1440.png');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dt-tpv', { state: 'detached' });

  // a template with two pages: both are in the dialog, "Vorlage verwenden" in the dialog makes a copy
  await page.goto(base + '/Templates?q=visitenkarte', { waitUntil: 'networkidle' });
  await ready();
  const visitTile = page.locator('.dt-tg').first();
  const visitId = await visitTile.getAttribute('data-template');
  await visitTile.locator('.dt-tg__open').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.dt-tpv[open]');
  await page.waitForFunction(() => document.querySelectorAll('dialog.dt-tpv .dt-tpv__page').length === 2);
  await page.locator('dialog.dt-tpv .dt-tpv__page').nth(1).scrollIntoViewIfNeeded();
  await settleSeen();
  await page.waitForFunction(() => document.querySelectorAll('dialog.dt-tpv .dt-tpv__page .is-ready').length === 2);
  check('Enter on the tile opens the dialog; a card with two pages shows both, named', (await page.$$eval('dialog.dt-tpv .dt-tpv__caption', c => c.map(x => x.textContent))).join('|').length > 3);
  await Promise.all([page.waitForURL(/\/Designs\/\d+\/Designer/), page.click('dialog.dt-tpv [data-use-template]')]);
  const copyId = Number(/Designs\/(\d+)\/Designer/.exec(page.url())[1]);
  created.push(copyId);
  const copy = await page.evaluate(async i => (await fetch('/api/designs/' + i)).json(), copyId);
  check('"Vorlage verwenden" in the dialog opens a COPY (new id) with both pages of the card', copyId !== Number(visitId) && copy.document.pages.length === 2, `${copyId} ${copy.name}`);
  const list = await api(page, '/api/templates');
  check('the copy is not a template, the template is still there, and the API lists the metadata of every template', !list.some(t => t.id === copyId) && list.some(t => t.id === Number(visitId)) && list.every(t => t.occasion && t.family && t.format && t.tags.length >= 3));
  // "Verwenden" on the picture does it without the dialog
  await page.goto(base + '/Templates?q=visitenkarte', { waitUntil: 'networkidle' });
  await ready();
  await page.locator('.dt-tg').first().hover();
  await Promise.all([page.waitForURL(/\/Designs\/\d+\/Designer/), page.locator('.dt-tg').first().locator('[data-use-template]').click()]);
  created.push(Number(/Designs\/(\d+)\/Designer/.exec(page.url())[1]));
  check('"Verwenden" on the picture opens a copy at once', created[1] !== copyId && created[1] !== Number(visitId), String(created[1]));

  // the dialog keeps the open sheet of a folded card (what is printed); only the tiles show the front
  await page.goto(base + '/Templates?format=card-a6-portrait', { waitUntil: 'networkidle' });
  await ready();
  await page.locator('.dt-tg .dt-tg__open').first().click();
  await page.waitForSelector('dialog.dt-tpv[open]');
  await page.waitForFunction(() => document.querySelectorAll('dialog.dt-tpv .dt-tpv__page').length === 2);
  await settleSeen();
  const sheet = await page.$eval('dialog.dt-tpv .dt-tpv__page .dt-designthumb', b => ({ viewBox: b.querySelector('svg').getAttribute('viewBox'), edge: !!b.querySelector('[data-dt-foldedge]') }));
  check('the dialog shows the whole open sheet of a folded card, without the fold edge of the tiles', sheet.viewBox === '0 0 210 148' && !sheet.edge, JSON.stringify(sheet));
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.dt-tpv', { state: 'detached' });

  // ------------------------------------------------------------------------------------------------ a phone
  const pctx = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const phone = await pctx.newPage();
  watch(phone, 'phone');
  await login(phone, accounts.designer);
  await phone.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await ready(phone);
  await settleSeen(phone);
  const small = await layout(phone);
  const touch = await phone.evaluate(() => { const h = s => { const r = document.querySelector(s).getBoundingClientRect(); return Math.min(r.width, r.height); }; return { filter: h('[data-gallery-filter]'), search: document.querySelector('[data-gallery-search]').getBoundingClientRect().height, chip: document.querySelector('.dt-gallery__chips .dt-chip').getBoundingClientRect().height, use: getComputedStyle(document.querySelector('.dt-tg [data-use-template]')).display, arrow: getComputedStyle(document.querySelector('.dt-gallery__arrow--next')).display }; });
  check('a phone has two columns, nothing scrolls sideways; what is tapped is 44 px high; no "Verwenden" and no arrows there', small.columns === 2 && small.sideways <= 0 && touch.filter >= 44 && touch.search >= 44 && touch.chip >= 44 && touch.use === 'none' && touch.arrow === 'none', JSON.stringify([small, touch]));
  await shot(phone, 'templates-gallery-390.png');
  await phone.evaluate(() => document.querySelector('.mat-main').scrollTo(0, 1200));
  await phone.waitForTimeout(200);
  check('the bar stays in sight while a phone scrolls', Math.abs((await box('.dt-gallery__bar', phone)).top - 56) <= 1);
  await phone.evaluate(() => document.querySelector('.mat-main').scrollTo(0, 0));
  await phone.locator('.dt-tg').nth(1).tap();
  await phone.waitForSelector('dialog.dt-tpv[open]');
  await phone.waitForFunction(() => document.querySelectorAll('dialog.dt-tpv .dt-tpv__page').length >= 1);
  await settleSeen(phone);
  await phone.$eval('dialog.dt-tpv', d => Promise.all(d.getAnimations().map(a => a.finished)));   // it slides in
  const sheetPhone = await phone.evaluate(() => { const r = s => document.querySelector('dialog.dt-tpv' + s).getBoundingClientRect().toJSON(); return { dlg: r(''), sheet: r(' .dt-tpv__sheet'), use: r(' [data-use-template]'), close: r(' .dt-tpv__close'), sideways: document.querySelector('.dt-tpv__frame').scrollWidth - innerWidth }; });
  check('a tap opens the preview over the whole screen: the picture is in sight without scrolling, the button at the bottom always', sheetPhone.dlg.width === 390 && sheetPhone.dlg.height === 844 && sheetPhone.sheet.top >= 0 && sheetPhone.sheet.bottom < 844 * 0.6 && sheetPhone.sheet.width > 240 && sheetPhone.use.bottom <= 844 && sheetPhone.use.height >= 44 && sheetPhone.close.height >= 44 && sheetPhone.sideways <= 0, JSON.stringify(sheetPhone));
  await shot(phone, 'templates-preview-390.png');
  await pctx.close();

  // ------------------------------------------------------------------------------------------------ the administrator edits, a member uses
  const actx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const admin = await actx.newPage();
  watch(admin, 'admin');
  check('the administrator signs in', await login(admin, accounts.admin));
  await admin.goto(base + '/Templates?q=visitenkarte', { waitUntil: 'networkidle' });
  await admin.waitForSelector('.dt-tg [data-tile-menu]');
  await admin.locator('.dt-tg').first().hover();
  await admin.locator('.dt-tg [data-tile-menu]').first().click();
  await admin.waitForSelector('.dt-menu [role=menuitem]');
  check('the administrator has "Bearbeiten" in the menu of the tile (not as a button)', (await admin.$$eval('.dt-menu [role=menuitem]', m => m.map(x => x.textContent.trim()))).join('|') === 'Bearbeiten' && (await admin.$$('dialog.dt-tpv')).length === 0);
  await Promise.all([admin.waitForURL(new RegExp(`/Designs/${visitId}/Designer`)), admin.click('.dt-menu [role=menuitem]')]);
  check('"Bearbeiten" opens the template itself in the designer', true);
  await actx.close();

  // ------------------------------------------------------------------------------------------------ the start page row and the search
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  const startTiles = await page.$$eval('[data-start-templates] .dt-tpl', els => els.map(e => e.querySelector('.dt-tg__name').textContent.trim()));
  check('the start page shows the twelve picks of the month, never two of a kind next to each other', startTiles.length === 12 && startTiles.every((t, i) => i === 0 || t !== startTiles[i - 1]), startTiles.join(' | '));
  await page.locator('[data-start-templates] .dt-tpl .dt-tg__open').first().click();
  await page.waitForSelector('dialog.dt-tpv[open]');
  await page.waitForFunction(() => document.querySelectorAll('dialog.dt-tpv .dt-tpv__page').length >= 1);
  check('a click on a tile of the start page opens "Vorlage ansehen" there too, with the variants', await page.isVisible('dialog.dt-tpv .dt-tpv__name') && (await page.$$('dialog.dt-tpv [role=radio]')).length >= 3);
  await page.keyboard.press('Escape');
  await page.goto(base + '/?q=supermarkt', { waitUntil: 'networkidle' });
  check('the search of the start page finds a template by its tag', (await page.$$eval('[data-found-templates] .dt-tpl .dt-tg__name', e => e.map(x => x.textContent.trim()))).some(x => x.startsWith('Regaletikett')));
  const inGallery = await api(page, '/api/templates/gallery?take=24&q=karte');
  await page.goto(base + '/?q=karte', { waitUntil: 'networkidle' });
  const foundOnStart = await page.evaluate(() => ({ families: Array.from(document.querySelectorAll('[data-found-templates] .dt-tg')).map(t => t.getAttribute('data-family')), count: Number(document.querySelector('#start-found-templates .dt-category__count').textContent) }));
  check('the start page finds the same templates in the same order as the gallery, one tile per family, and says how many there are', foundOnStart.count === inGallery.total && new Set(foundOnStart.families).size === foundOnStart.families.length && foundOnStart.families.every((k, i) => k === inGallery.families[i].key), JSON.stringify([foundOnStart, inGallery.total]));

  // ------------------------------------------------------------------------------------------------ "Mehr Formate" and the folded card
  await page.evaluate(() => window.DtCreate.open());
  await page.waitForSelector('dialog#dt-create[open]');
  check('the create dialog keeps its eleven tiles and has a closed list "Mehr Formate"', (await page.$$('dialog#dt-create .dt-formats [data-format]')).length === 11 && !(await page.getAttribute('dialog#dt-create details[data-more-formats]', 'open') !== null));
  await page.click('dialog#dt-create [data-more-formats] > summary');
  const more = await page.$$eval('dialog#dt-create .dt-moreformats__item', els => els.map(e => e.getAttribute('data-format')));
  const groupTitles = await page.$$eval('dialog#dt-create .dt-moreformats__title', els => els.map(e => e.textContent));
  check('"Mehr Formate" lists the sizes in groups (cards and postcards first) with the folded cards among them', more.length >= 25 && groupTitles[0] === 'Klappkarten und Postkarten' && ['card-a6-portrait', 'card-a6-landscape', 'card-square-145', 'table-card', 'certificate-a4', 'facebook-cover', 'poster-a2-portrait'].every(k => more.includes(k)) && !more.includes('price-tag'), groupTitles.join('|'));
  check('a folded card says its folded size', /gefaltet 105 × 148 mm/.test(await page.textContent('dialog#dt-create [data-format="card-a6-portrait"]')));
  await shot(page, 'templates-create-more-1440.png');
  await Promise.all([page.waitForURL(/\/Designs\/\d+\/Designer/), page.click('dialog#dt-create [data-format="card-a6-portrait"]')]);
  const cardId = Number(/Designs\/(\d+)\/Designer/.exec(page.url())[1]);
  created.push(cardId);
  const cardDoc = (await api(page, '/api/designs/' + cardId)).document;
  check('a click creates the card: the open sheet 210 x 148 mm, fold vertical, two named pages', cardDoc.fold === 'vertical' && cardDoc.width === 210 && cardDoc.height === 148 && cardDoc.pages.map(p => p.name).join('|') === 'Außen (Rückseite | Vorderseite)|Innen', JSON.stringify(cardDoc.pages.map(p => p.name)));
  await page.waitForSelector('#dt-fold:not([hidden])');
  const guides = await page.evaluate(() => ({
    line: !!document.querySelector('#dt-fold [data-fold-line="vertical"]'), safe: document.querySelectorAll('#dt-fold [data-fold-safe]').length,
    inSheet: !!document.querySelector('#dt-sheet #dt-fold'), inPage: !!document.querySelector('#dt-page #dt-fold, #dt-page [data-fold-line]'), pe: getComputedStyle(document.getElementById('dt-fold')).pointerEvents,
    lineBox: document.querySelector('#dt-fold [data-fold-line]').getBoundingClientRect().toJSON(), sheetBox: document.getElementById('dt-sheet').getBoundingClientRect().toJSON(),
  }));
  check('the editor draws a dashed fold line in the middle and a safe margin in each half, in a layer of the sheet that is no part of the page', guides.line && guides.safe === 2 && guides.inSheet && !guides.inPage && guides.pe === 'none' && Math.abs(guides.lineBox.left - (guides.sheetBox.left + guides.sheetBox.width / 2)) < 2, JSON.stringify(guides));
  check('the safe margin is 4 mm (a card): the first half starts at 4 / 210 of the sheet', await page.evaluate(() => { const b = document.querySelector('#dt-fold [data-fold-safe="0"]'); return Math.abs(parseFloat(b.style.getPropertyValue('--dt-fx')) - (4 / 210 * 100)) < 0.1; }));
  check('the second page "Innen" has the guides too', await (async () => { await page.keyboard.press('Escape'); await page.click('#dt-pages [role=tab]:nth-child(2), #dt-pages > *:nth-child(2)'); await page.waitForTimeout(300); return page.isVisible('#dt-fold [data-fold-line]'); })());
  // the guides are never part of the drawing: the engine makes the same picture with and without a fold, and the page layer holds no guide
  const same = await page.evaluate(async () => {
    const engine = window.DtEngine;
    const d = window.DtDesigner.app.doc;
    const withFold = engine.toStandaloneSvg ? await engine.toStandaloneSvg(d, engine.sampleValues(d), { page: 0, fonts: [] }) : '';
    const plain = JSON.parse(JSON.stringify(d));
    delete plain.fold;
    const without = engine.toStandaloneSvg ? await engine.toStandaloneSvg(engine.normalize(plain), engine.sampleValues(d), { page: 0, fonts: [] }) : '';
    const svgOf = typeof withFold === 'string' ? withFold : (withFold && withFold.svg) || '';
    return { equal: svgOf.length > 100 && svgOf === (typeof without === 'string' ? without : (without && without.svg) || ''), hasFoldWord: /fold/i.test(svgOf) };
  });
  check('the drawing (download, print, thumbnail, public view) is the same with and without a fold: nothing of the guides is in it', same.equal && !same.hasFoldWord, JSON.stringify(same));
  await page.click('#dt-pages > *:nth-child(1)').catch(() => { });
  // the toolbar of the page: Falz
  await page.click('.dt-stage, #dt-stage', { position: { x: 5, y: 5 } }).catch(() => { });
  await page.click('#dt-ctx button[aria-label="Falz (Klappkarte)"]');
  await page.waitForSelector('.dt-pop [data-value="horizontal"]');
  await page.click('.dt-pop [data-value="horizontal"]');
  check('"Falz" switches to a horizontal fold: the line runs through the middle of the page, one undo step', await page.evaluate(() => { const l = document.querySelector('#dt-fold [data-fold-line]'); return l.getAttribute('data-fold-line') === 'horizontal' && window.DtDesigner.app.doc.fold === 'horizontal'; }));
  await page.click('.dt-pop .mat-switch');
  check('"Hilfslinien zeigen" off hides the guides (the document keeps its fold)', await page.evaluate(() => document.getElementById('dt-fold').hidden && window.DtDesigner.app.doc.fold === 'horizontal'));
  await page.click('.dt-pop .mat-switch');
  await page.click('.dt-pop [data-value="none"]');
  check('"Keiner" takes the fold away: no guides, no fold in the document', await page.evaluate(() => document.getElementById('dt-fold').hidden && !('fold' in window.DtDesigner.app.doc)));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  check('undo brings the fold back', await page.evaluate(() => window.DtDesigner.app.doc.fold === 'horizontal' && !document.getElementById('dt-fold').hidden));
  await shot(page, 'templates-fold-1440.png');

  // a one-page design that gets a fold becomes a card with two named pages
  const plainMade = await postJson(page, '/api/designs', { preset: 'a5-landscape' });
  created.push(plainMade.body.id);
  await page.goto(base + plainMade.body.url, { waitUntil: 'networkidle' });
  await page.waitForSelector('#dt-ctx');
  check('a design without a fold has no guides', await page.evaluate(() => document.getElementById('dt-fold').hidden));
  await page.click('#dt-ctx button[aria-label="Falz (Klappkarte)"]');
  await page.click('.dt-pop [data-value="vertical"]');
  check('"Senkrecht" on a one-page design adds the page "Innen" and names both', await page.evaluate(() => { const d = window.DtDesigner.app.doc; return d.fold === 'vertical' && d.pages.length === 2 && d.pages.map(p => p.name).join('|') === 'Außen (Rückseite | Vorderseite)|Innen'; }));
  await page.keyboard.press('Escape');

  // ------------------------------------------------------------------------------------------------ the panel Vorlagen of the editor
  await page.click('#dt-rail button:has-text("Vorlagen")');
  await page.waitForSelector('.dt-tpl__cell');
  const filters = await page.$$eval('.dt-tplfilter', s => s.map(x => x.getAttribute('data-filter') + ':' + x.options.length));
  check('the panel has compact filters: Anlass and Format', filters.length === 2 && filters[0].startsWith('occasion:') && Number(filters[0].split(':')[1]) >= 6 && Number(filters[1].split(':')[1]) >= 5, filters.join(' | '));
  // the panel starts with what fits the page (here: A5 landscape with a vertical fold = the folded card A6), and shows its front
  const panelFormat = () => page.$eval('.dt-tplfilter[data-filter=format]', s => s.value);
  const panelTiles = () => page.evaluate(async () => { const all = new Map((await (await fetch('/api/templates')).json()).map(t => [String(t.id), t])); return Array.from(document.querySelectorAll('.dt-tpl__cell')).map(c => { const t = all.get(c.querySelector('.dt-tpl__item').getAttribute('data-template')); return { format: t.format, ratio: t.width / t.height, fold: t.fold, meta: c.querySelector('.dt-tpl__meta').textContent, formatName: t.formatName }; }); });
  const fitting = await panelTiles();
  check('the panel starts with "Passend zur Seite": only templates of the proportions and the fold of the page', (await panelFormat()) === '@page' && fitting.length >= 5 && fitting.every(t => Math.abs(t.ratio - 210 / 148) < 0.05 && t.fold === 'vertical'), JSON.stringify(fitting.slice(0, 5)));
  await page.waitForSelector('.dt-tpl__cell:first-child .dt-tpl__thumb.is-ready > svg');
  const panelThumb = await page.$eval('.dt-tpl__cell:first-child .dt-tpl__thumb > svg', s => ({ viewBox: s.getAttribute('viewBox'), clipped: !!s.querySelector(':scope > g[clip-path] [data-el-id]') && !s.querySelector(':scope > [data-el-id]'), edge: !!s.querySelector('[data-dt-foldedge=left]') }));
  check('a tile of the panel is the front of the card, cut at its edge', panelThumb.viewBox === '105 0 105 148' && panelThumb.clipped && panelThumb.edge, JSON.stringify(panelThumb));
  await page.selectOption('.dt-tplfilter[data-filter=format]', 'poster-a3-portrait');
  const panelPosters = await panelTiles();
  check('a format chosen in the panel shows that format on every tile and names it below', panelPosters.length >= 5 && panelPosters.every(t => t.format === 'poster-a3-portrait' && t.meta.endsWith(t.formatName)), JSON.stringify(panelPosters.slice(0, 5)));
  await page.click('#dt-rail button:has-text("Text")');
  await page.click('#dt-rail button:has-text("Vorlagen")');
  await page.waitForSelector('.dt-tpl__cell');
  await page.waitForFunction(() => document.querySelector('.dt-tplfilter[data-filter=format]').options.length > 1);
  check('the choice of the person stays when the panel is opened again', (await panelFormat()) === 'poster-a3-portrait', await panelFormat());
  await page.selectOption('.dt-tplfilter[data-filter=format]', '');
  const cells = (await page.$$('.dt-tpl__cell')).length;
  await page.selectOption('.dt-tplfilter[data-filter=occasion]', 'Social Media');
  const socialCount = new Set((await api(page, '/api/templates')).filter(x => x.occasion === 'Social Media').map(x => x.family)).size;
  await page.waitForFunction(n => document.querySelectorAll('.dt-tpl__cell').length === n, socialCount);
  check('the occasion narrows the panel to the families of that occasion (' + socialCount + ')', (await page.$$('.dt-tpl__cell')).length === socialCount && cells > socialCount);
  await page.selectOption('.dt-tplfilter[data-filter=occasion]', '');
  await page.fill('.dt-psearch', 'supermarkt');
  await page.waitForFunction(() => document.querySelectorAll('.dt-tpl__cell').length === 5);
  check('the search of the panel looks at the tags too ("supermarkt": five families, among them the Regaletikett)', (await page.$$eval('.dt-tpl__item', l => l.map(x => x.getAttribute('title')))).some(x => x.startsWith('Regaletikett')));
  await page.fill('.dt-psearch', '');
  await page.selectOption('.dt-tplfilter[data-filter=format]', '@page');
  await page.waitForFunction(() => document.querySelectorAll('.dt-tpl__cell').length >= 1);
  check('"Passend zur Seite" keeps the templates of the proportions of the page (a5 landscape = 210 x 148: about 1.42 to 1)', (await page.$$eval('.dt-tpl__item', l => l.map(x => x.getAttribute('title')))).length >= 1, (await page.$$eval('.dt-tpl__item', l => l.map(x => x.getAttribute('title')))).join(' | '));
  await shot(page, 'templates-panel-1440.png');
  // nothing of the library fits such a page: all formats, and the select says so
  const oddMade = await postJson(page, '/api/designs', { preset: 'custom', width: 400, height: 40, unit: 'mm' });
  created.push(oddMade.body.id);
  await page.goto(base + oddMade.body.url, { waitUntil: 'networkidle' });
  await page.waitForSelector('#dt-ds:not(.is-loading)');
  if (!(await page.$('.dt-psearch[aria-label="Vorlagen suchen"]'))) { await page.click('#dt-rail button:has-text("Vorlagen")'); }
  await page.waitForSelector('.dt-tpl__cell');
  check('a page that no template fits starts with "Alle Formate"', (await panelFormat()) === '' && (await page.$$('.dt-tpl__cell')).length >= 100, (await panelFormat()) + ' ' + (await page.$$('.dt-tpl__cell')).length);

  // ------------------------------------------------------------------------------------------------ the tab Deko of the media browser
  const deko = await api(page, '/api/assets?take=300&category=Deko');
  if (deko.length) {
    await page.evaluate(() => { window.__picked = null; window.DtMedia.pick({ tab: 'deko' }, key => { window.__picked = key; }); });
    await page.waitForSelector('dialog.dt-media[open] .dt-media__tile');
    const tabs = await page.$$eval('.dt-media__tab', t => t.map(x => x.textContent));
    check('the media browser has the tab Deko between Logos and Alle', tabs.join('|').includes('Logos|Deko|Alle'), tabs.join('|'));
    const chips = await page.$$eval('.dt-media__chip', c => c.map(x => x.textContent));
    check('the tab Deko has chips for its groups (Alle and at least 8 groups with their counts)', chips.length >= 9 && /^Alle \(\d+\)$/.test(chips[0]) && chips.slice(1).every(c => /\(\d+\)$/.test(c)), chips.join(' | '));
    // the chips come from the server (all groups, not only those of the first page): the same list as the API says
    const apiGroups = await api(page, '/api/assets/groups?category=Deko');
    check('the chips are the groups of the whole Deko pack (the list of /api/assets/groups, with its counts)', apiGroups.length >= 9 && JSON.stringify(chips.slice(1)) === JSON.stringify(apiGroups.map(g => g.name + ' (' + g.count + ')')), chips.join(' | '));
    const total = apiGroups.reduce((n, g) => n + g.count, 0);
    check('"Alle" counts every piece, and the grid pages (a first page, "Mehr laden" until all are there)', chips[0] === 'Alle (' + total + ')' && total > (await page.$$('.dt-media__tile')).length && await page.isVisible('.dt-media__more'));
    const firstPageTiles = (await page.$$('.dt-media__tile')).length;
    await page.click('.dt-media__more');
    await page.waitForFunction(n => document.querySelectorAll('.dt-media__tile').length > n, firstPageTiles);
    const before = (await page.$$('.dt-media__tile')).length;
    const lastGroup = apiGroups[apiGroups.length - 1].name;
    await page.click('.dt-media__chip[data-chip="' + lastGroup + '"]');
    await page.waitForFunction(g => { const t = Array.from(document.querySelectorAll('.dt-media__tile')); return t.length > 0 && t.every(x => x.getAttribute('title').startsWith(g + ' · ')); }, lastGroup);
    const after = (await page.$$('.dt-media__tile')).length;
    check('a group chip shows only that group (the tiles drop the group from their names)', after > 0 && after < before && (await page.$$eval('.dt-media__tile', n => { const g = document.querySelector('.dt-media__chip[aria-pressed=true]').textContent.split(' (')[0]; return n.every(x => x.getAttribute('title').startsWith(g + ' · ') && !x.querySelector('.dt-media__name').textContent.startsWith(g)); })));
    await shot(page, 'templates-deko-1440.png');
    await page.click('.dt-media__tile');
    await page.waitForFunction(() => window.__picked);
    check('a click on a piece picks its key (deko-...)', /^deko-/.test(await page.evaluate(() => window.__picked)));
  } else {
    check('the Deko pack is seeded (category Deko in the library)', false, 'no Deko piece in /api/assets');
  }

  // ------------------------------------------------------------------------------------------------ every template draws without a warning
  await page.goto(base + '/Templates', { waitUntil: 'networkidle' });
  const report = await page.evaluate(async () => {
    const engine = window.DtEngine;
    const fonts = (await (await fetch('/api/fonts')).json()).map(f => ({ family: f.family, weight: f.weight, style: f.style, url: f.url }));
    const icons = (await (await fetch('/lib/icons.json')).json()).icons;
    const templates = await (await fetch('/api/templates')).json();
    const out = [];
    for (const t of templates) {
      const doc = engine.normalize((await (await fetch('/api/designs/' + t.id)).json()).document);
      const warnings = [];
      let drawn = 0;
      const host = document.createElement('div');
      for (let p = 0; p < doc.pages.length; p++) {
        for (const mode of ['output', 'editor']) {
          const svg = await engine.renderInto(host, doc, engine.sampleValues(doc), {
            page: p, mode, fonts, idPrefix: 'tc' + p + mode + '-',
            assetUrl: key => '/media/' + encodeURIComponent(key),
            icon: name => (icons[name] ? icons[name].b : null),
            onWarning: m => warnings.push(`${t.name} S.${p + 1}: ${m}`),
          });
          if (mode === 'output' && svg.querySelectorAll('rect, path, text, image, ellipse, polygon').length > 0) drawn++;
        }
      }
      out.push({ name: t.name, pages: doc.pages.length, drawn, warnings: Array.from(new Set(warnings)) });
    }
    return out;
  });
  check('the engine draws every page of every template (' + report.length + ' templates)', report.length >= 330 && report.every(r => r.drawn === r.pages), JSON.stringify(report.filter(r => r.drawn !== r.pages)));
  const warned = report.flatMap(r => r.warnings);
  check('no template makes the engine warn (missing medium, icon, font, invalid code)', warned.length === 0, warned.join(' | '));

  // ------------------------------------------------------------------------------------------------ the viewer
  const vctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const viewer = await vctx.newPage();
  watch(viewer, 'viewer');
  check('the viewer signs in', await login(viewer, accounts.viewer));
  await viewer.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await viewer.waitForSelector('.dt-tg');
  const vTiles = await viewer.$$('.dt-tg');
  check('a second member sees the templates with "Vorlage verwenden" enabled and no "Bearbeiten"', vTiles.length >= 10 && (await viewer.$$('.dt-tg button[disabled]')).length === 0 && (await viewer.$$('.dt-tg .mat-btn--primary[data-use-template]')).length === vTiles.length && (await viewer.$$('.dt-tg [data-tile-menu]')).length === 0);
  const used = await postJson(viewer, `/api/designs/${visitId}/use-template`, {});
  check('the API gives them their own copy (200); the template itself they cannot delete (403)', used.status === 200 && used.body.id !== Number(visitId) && (await postJson(viewer, `/api/designs/${visitId}/delete`, {})).status === 403, JSON.stringify(used));
  if (used.status === 200) { await postJson(viewer, `/api/designs/${used.body.id}/delete`, {}); }
  await vctx.close();

  // ------------------------------------------------------------------------------------------------ the create dialog on a phone
  const pcreate = await newContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await pcreate.newPage();
  watch(p, 'phone');
  await login(p, accounts.designer);
  await p.goto(base + '/Templates', { waitUntil: 'networkidle' });
  await p.waitForSelector('.dt-tg');
  await p.evaluate(() => window.DtCreate.open());
  await p.waitForSelector('dialog#dt-create[open]');
  await p.click('dialog#dt-create [data-more-formats] > summary');
  check('phone: "Mehr Formate" fits the dialog', await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1 && document.querySelector('.dt-moreformats__item').getBoundingClientRect().right <= window.innerWidth));
  await shot(p, 'templates-create-more-390.png');
  await pcreate.close();

  for (const id of created) await postJson(page, `/api/designs/${id}/delete`, {});
  check('no console errors and no CSP violations', problems.length === 0, problems.join(' | '));
  await browser.close();
  let failed = 0;
  for (const r of results) {
    if (!r.ok) { failed++; }
    console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.detail && !r.ok ? ' - ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed} of ${results.length} checks passed. Screenshots in ${outDir}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => { results.filter(r => !r.ok).forEach(r => console.log(`FAIL ${r.name} - ${r.detail || ''}`)); console.error(`stopped after ${results.length} checks`, e); process.exit(1); });
