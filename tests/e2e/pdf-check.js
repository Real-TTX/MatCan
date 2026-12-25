// Checks the PDF of the editor (js/dt-pdf.js, the dialog "Herunterladen") in the real app:
//  - the dialog offers PNG, JPG, PDF, SVG (printing is the printer button), the switch for bleed is there for a design in mm only, it fits a phone (nothing sideways, targets of 44 px)
//  - the font reader (lib/fontkit-*.min.js) is loaded with the first PDF, not with the editor; no violation of the content security policy; it works without a connection afterwards
//  - one file named like the design with the pages chosen, each exactly as large as the design (mm and px), text that can be found, real fonts, shapes and SVG pictures without a single bitmap
//  - pictures: a JPEG goes in byte by byte, transparency becomes a mask, an effect is drawn for that picture only; an emoji stays searchable
//  - bleed: MediaBox, BleedBox and TrimBox
//  - eight templates of different kinds: page sizes, every word, no bitmaps, small files
// How the PDF LOOKS is not checked here (that takes a PDF renderer, see docs/EDITOR.md "PDF"): the files are written to the output folder, open them after a change of dt-pdf.js.
//
//   node pdf-check.js [base url, default http://localhost:3043] [--out <folder for the files and screenshots, default: the temp folder>]
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./lib.js');
const E = require('./editor-lib.js');
const { readPdf } = require('./pdf-read.js');

const args = process.argv.slice(2);
const { base, problems, watch, launch, newContext, login, ensureAccounts, postJson } = lib(args, { ignore: /ERR_INTERNET_DISCONNECTED|status of (403|409)/ });
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(os.tmpdir(), 'matcan-pdf-check'));
fs.mkdirSync(outDir, { recursive: true });

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); };
const shot = (page, name) => page.screenshot({ path: path.join(outDir, 'pdf-' + name + '-' + page.viewportSize().width + '.png') });
const MM = 72 / 25.4;
const near = (a, b, tolerance) => Math.abs(a - b) <= (tolerance || 0.01);
const boxIs = (box, x1, y1, x2, y2) => !!box && [x1, y1, x2, y2].every((v, i) => near(box[i], v));

// folded card, business card, poster A3, post for Instagram, gradients and patterns, curved text, form, QR code
const TEMPLATES = ['geburtstagskarte-klassisch', 'visitenkarte-modern', 'plakat-kino-neon', 'instagram-angebot-geteilt', 'halloween-night', 'etikett-rund-stempel', 'kursanmeldung-klassisch', 'flyer-benefizkonzert-typo-plakat'];

const text = (id, y, words, more) => Object.assign({ id, type: 'text', x: 8, y, w: 134, h: 16, text: words, fontFamily: 'Montserrat', fontWeight: 700, fontSize: 22, color: '#1b2733' }, more || {});

(async () => {
  const browser = await launch();
  const made = [];
  let page;
  try {
    const accounts = await ensureAccounts(browser);
    const context = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    watch(page, 'editor');
    const requests = [];
    page.on('request', r => requests.push(new URL(r.url()).pathname));
    check('the person signs in', await login(page, accounts.designer));

    const design = async (body, name, pages) => {
      const d = await E.createDesign(page, postJson, body);
      made.push(d.id);
      await postJson(page, `/api/designs/${d.id}/rename`, { name });
      const doc = await page.evaluate(async id => (await fetch('/api/designs/' + id)).json(), d.id);
      const saved = await postJson(page, '/api/designs/' + d.id, { revision: doc.revision, document: Object.assign({}, doc.document, { pages }), autosave: false });
      if (saved.status !== 200) { throw new Error('the design could not be saved: ' + JSON.stringify(saved.body)); }
      return d.id;
    };
    const openDialog = async p => { await p.click('#dt-download'); await p.waitForSelector('dialog.dt-downloaddlg[open]'); };
    const choose = (p, format) => p.click('.dt-dl__formats [data-fmt="' + format + '"]');
    const save = async (p, name) => {
      const [download] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('dialog.dt-downloaddlg button[data-value="go"]')]);
      const file = await E.readDownload(download);
      await p.waitForSelector('dialog.dt-downloaddlg', { state: 'detached' });
      fs.writeFileSync(path.join(outDir, name + '.pdf'), file);
      return { name: download.suggestedFilename(), size: file.length, pdf: readPdf(file) };
    };

    // ------------------------------------------------------------------------------------------------ 1. the dialog and a design of two pages
    const id = await design({ preset: 'price-tag' }, 'PDF-Check Preisschild', [1, 2].map(n => ({
      id: 'p' + n, name: '', background: { color: '#fff4d6' },
      elements: [
        { id: 'band' + n, type: 'shape', shape: 'rect', x: 0, y: 0, w: 150, h: 22, fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#0a7590' }, { offset: 1, color: '#1fb3d6' }] } },
        text('t' + n, 30, 'Büffelkäse Seite ' + n), text('s' + n, 48, 'GESPERRT', { letterSpacing: 0.2 }),
        text('h' + n, 64, 'Schatten', { shadow: { color: '#000000', opacity: 0.5, blur: 0, x: 0.6, y: 0.6 }, outline: { color: '#ffffff', width: 1 } }),
        { id: 'icon' + n, type: 'icon', icon: 'star', x: 120, y: 60, w: 20, h: 20, color: '#a05000' },
        { id: 'qr' + n, type: 'qr', x: 96, y: 60, w: 20, h: 20, value: 'https://example.org/' + n },
      ],
    })));
    await E.openDesigner(page, base, id);
    check('the font reader is not loaded with the editor', !requests.some(r => /fontkit/.test(r)) && requests.some(r => /dt-pdf\.js$/.test(r)));
    await openDialog(page);
    const formats = await page.$$eval('.dt-dl__format', f => f.map(x => x.textContent.trim()));
    check('the dialog offers PNG, JPG, PDF and SVG; printing is not a file', formats.join('|') === 'PNG|JPG|PDF|SVG', formats.join('|'));
    await choose(page, 'png');   // a design in mm starts with PDF
    check('the switch for the bleed is for a PDF only', !(await page.isVisible('dialog.dt-downloaddlg >> text=Beschnitt')));
    await choose(page, 'pdf');
    const facts = await page.evaluate(() => {
      const d = document.querySelector('dialog.dt-downloaddlg');
      const shown = e => !!e && e.getClientRects().length > 0;
      return { size: shown(d.querySelector('.dt-dl__pixels')), pages: shown(d.querySelector('[data-pages]')), button: d.querySelector('button[data-value="go"]').textContent.trim(), text: d.innerText };
    });
    check('PDF: pages and bleed, no pixel size; one file, so the button does not say ZIP', !facts.size && facts.pages && facts.button === 'Herunterladen' && facts.text.includes('3 mm Beschnitt mit Schnittmarken'), JSON.stringify(facts));
    await shot(page, 'dialog');
    let got = await save(page, 'zwei-seiten');
    check('one file with the name of the design', got.name === 'PDF-Check Preisschild.pdf', got.name);
    check('the file is a sound PDF with the name as its title', got.pdf.problems.length === 0 && got.pdf.title === 'PDF-Check Preisschild', got.pdf.problems.join(', ') + ' ' + got.pdf.title);
    check('two pages of exactly 150 x 100 mm', got.pdf.pages.length === 2 && got.pdf.pages.every(p => boxIs(p.media, 0, 0, 150 * MM, 100 * MM)), JSON.stringify(got.pdf.pages.map(p => p.media)));
    check('the words can be found, once each: umlauts, letter spacing, a text with shadow and outline',
      got.pdf.pages.every((p, i) => p.text.includes('Büffelkäse Seite ' + (i + 1)) && p.text.split('GESPERRT').length === 2 && p.text.split('Schatten').length === 2), JSON.stringify(got.pdf.pages.map(p => p.text)));
    check('real fonts, no bitmap, a small file', got.pdf.pages.every(p => p.images.length === 0 && p.fonts.join() === 'Montserrat-700') && got.size < 60000, got.size + ' bytes, ' + JSON.stringify(got.pdf.pages.map(p => p.fonts)));
    check('the font reader was loaded for the PDF', requests.filter(r => /\/lib\/fontkit-[\d.]+\.min\.js$/.test(r)).length === 1);

    // this page / a choice
    await openDialog(page);
    await choose(page, 'pdf');
    await page.click('.mat-seg__btn[data-pages="choice"]');
    await page.$$eval('.dt-dl__choice input', boxes => boxes.forEach((b, i) => { if (b.checked !== (i === 1)) { b.click(); } }));
    got = await save(page, 'auswahl');
    check('a choice of pages: only page 2 is in the file', got.pdf.pages.length === 1 && got.pdf.pages[0].text.includes('Seite 2') && got.name === 'PDF-Check Preisschild.pdf', got.name + ' ' + got.pdf.pages.length);

    // ------------------------------------------------------------------------------------------------ 2. bleed
    await openDialog(page);
    await choose(page, 'pdf');
    await page.click('dialog.dt-downloaddlg .mat-switch:has-text("Beschnitt")');
    await shot(page, 'dialog-bleed');
    got = await save(page, 'beschnitt');
    const m = 9 * MM;
    const p0 = got.pdf.pages[0];
    check('bleed: the trim box is the design, 3 mm more is the bleed box, the marks have 6 mm around that',
      boxIs(p0.trim, m, m, m + 150 * MM, m + 100 * MM) && boxIs(p0.bleed, 6 * MM, 6 * MM, 12 * MM + 150 * MM, 12 * MM + 100 * MM) && boxIs(p0.media, 0, 0, 168 * MM, 118 * MM), JSON.stringify([p0.media, p0.bleed, p0.trim]));
    check('bleed: the text is in the file once, without bitmaps', p0.text.split('Büffelkäse').length === 2 && p0.images.length === 0);

    // ------------------------------------------------------------------------------------------------ 3. without a connection
    await page.reload();
    await page.waitForSelector('#dt-ds:not(.is-loading)');
    await E.idle(page);
    if (await page.evaluate(() => !!navigator.serviceWorker && !!navigator.serviceWorker.controller)) {
      await context.setOffline(true);
      await openDialog(page);
      await choose(page, 'pdf');
      got = await save(page, 'ohne-verbindung');
      check('without a connection the PDF is made from what the browser kept', got.pdf.problems.length === 0 && got.pdf.pages.length === 2 && got.pdf.pages[0].fonts.length === 1 && got.pdf.pages[0].text.includes('Büffelkäse'), got.pdf.problems.join());
      await context.setOffline(false);
    } else { check('the service worker controls the editor (needed for the PDF without a connection)', false); }

    // ------------------------------------------------------------------------------------------------ 3b. single words in another style
    const words = 'Ein fettes, ein kursives und ein rotes Wort';
    const span = (word, style) => Object.assign({ start: words.indexOf(word), end: words.indexOf(word) + word.length }, style);
    const spans = [span('fettes', { weight: 700 }), span('kursives', { italic: true }), span('rotes', { color: '#dc2626', underline: true, weight: 700 })];
    await E.openDesigner(page, base, await design({ preset: 'price-tag' }, 'PDF-Check Worte', [{ id: 'p1', name: '', background: { color: '#ffffff' },
      elements: [text('a', 10, words, { fontWeight: 400, fontSize: 16, spans }), text('b', 40, words, { fontWeight: 400, fontSize: 16, spans, outline: { color: '#facc15', width: 1 } }), text('c', 60, words, { fontWeight: 400, fontSize: 16, h: 30, curve: 15, spans })] }]));
    await openDialog(page);
    await choose(page, 'pdf');
    got = await save(page, 'worte');
    const said = got.pdf.pages[0].text.replace(/\n/g, '');      // the reader of the checks begins a line for every piece
    check('styled words: found once in a straight text, in one with an outline and in a curved one, each style with its real font, no bitmap', got.pdf.problems.length === 0 && said.split(words).length === 4 && got.pdf.pages[0].images.length === 0
      && got.pdf.pages[0].fonts.slice().sort().join() === 'Montserrat-400,Montserrat-400Italic,Montserrat-700', JSON.stringify([said, got.pdf.pages[0].fonts]));

    // ------------------------------------------------------------------------------------------------ 4. pictures, effects, an emoji
    const uploaded = await page.evaluate(async () => {
      const make = (type, draw) => { const c = document.createElement('canvas'); c.width = 800; c.height = 500; draw(c.getContext('2d')); return new Promise(r => c.toBlob(r, type, 0.9)); };
      const jpeg = await make('image/jpeg', x => { const g = x.createLinearGradient(0, 0, 800, 500); g.addColorStop(0, '#5aa9e6'); g.addColorStop(1, '#1d3a1a'); x.fillStyle = g; x.fillRect(0, 0, 800, 500); });
      const png = await make('image/png', x => { x.fillStyle = 'rgba(200, 0, 90, .6)'; x.arc(400, 250, 200, 0, 7); x.fill(); });
      const form = new FormData();
      form.append('files', new File([jpeg], 'pdf-check-foto.jpg', { type: 'image/jpeg' }));
      form.append('files', new File([png], 'pdf-check-alpha.png', { type: 'image/png' }));
      const res = await (await fetch('/api/assets/upload', { method: 'POST', headers: { RequestVerificationToken: document.querySelector('meta[name=dt-csrf]').content }, body: form })).json();
      return { keys: res.uploaded.map(u => u.key), jpeg: Array.from(new Uint8Array(await (await fetch(res.uploaded[0].url)).arrayBuffer())) };
    });
    const image = (n, x, asset, more) => Object.assign({ id: 'i' + n, type: 'image', x, y: 10, w: 40, h: 25, source: { asset }, fit: 'cover' }, more || {});
    const pictures = await design({ preset: 'price-tag' }, 'PDF-Check Bilder', [{ id: 'p1', name: '', background: { color: '#ffffff' }, elements: [
      image(1, 5, uploaded.keys[0], { mask: 'circle' }), image(2, 50, uploaded.keys[1], { fit: 'contain' }), image(3, 95, uploaded.keys[0], { filters: { blur: 4, grayscale: true } }),
      image(4, 5, 'flag-de', { y: 45, fit: 'contain' }), text('e1', 80, 'Party 🎉 bis 4 Uhr'),
    ] }]);
    await E.openDesigner(page, base, pictures);
    await openDialog(page);
    await choose(page, 'pdf');
    got = await save(page, 'bilder');
    const images = got.pdf.pages[0].images;
    check('a JPEG is in the file byte by byte', images.some(i => i.jpeg && Buffer.from(i.data).equals(Buffer.from(uploaded.jpeg))), JSON.stringify(images.map(i => [i.width, i.height, i.jpeg])));
    check('four bitmaps: the photo, the one with transparency (a mask), the blurred one, the emoji; the flag is made of vectors', images.length === 4 && images.filter(i => i.mask).length === 3, JSON.stringify(images.map(i => [i.width, i.height, i.jpeg, i.mask])));
    check('the text around the emoji and the emoji can be found', /Party .*bis 4 Uhr/.test(got.pdf.pages[0].text) && got.pdf.pages[0].text.includes('🎉'), got.pdf.pages[0].text);

    // ------------------------------------------------------------------------------------------------ 5. a design in pixels, on a phone
    const post = await design({ preset: 'custom', width: 1080, height: 1350, unit: 'px' }, 'PDF-Check Beitrag', [{ id: 'p1', name: '', background: { color: '#24425c' }, elements: [text('x1', 200, 'Hallo Welt', { x: 100, w: 880, h: 200, color: '#ffffff', fontSize: 80 })] }]);
    const phone = await newContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const mobile = await phone.newPage();
    watch(mobile, 'phone');
    await login(mobile, accounts.designer);
    for (const [name, which] of [['mm', id], ['px', post]]) {
      await E.openDesigner(mobile, base, which);
      await openDialog(mobile);
      const start = await mobile.getAttribute('.dt-dl__formats [aria-checked="true"]', 'data-fmt');
      check('without a memory a design in ' + name + ' starts with ' + (name === 'mm' ? 'PDF' : 'PNG'), start === (name === 'mm' ? 'pdf' : 'png'), start);
      await mobile.tap('.dt-dl__formats [data-fmt="pdf"]');
      if (name === 'mm') { await mobile.tap('.mat-seg__btn[data-pages="choice"]'); }
      const fit = await mobile.evaluate(() => {
        const d = document.querySelector('dialog.dt-downloaddlg');
        const targets = Array.from(d.querySelectorAll('button, label:has(input)')).filter(e => e.getClientRects().length > 0).map(e => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), h: Math.round(r.height), out: r.left < 0 || r.right > window.innerWidth + 0.5 }; });
        return { sideways: Array.from(d.querySelectorAll('*')).concat(d).some(e => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)), small: targets.filter(t => t.h < 44 || t.out), bleed: d.innerText.includes('Beschnitt') };
      });
      check('phone, ' + name + ': nothing scrolls sideways, every target has 44 px', !fit.sideways && fit.small.length === 0, JSON.stringify(fit.small));
      check('phone, ' + name + ': the switch for the bleed is ' + (name === 'mm' ? 'there' : 'not there (nobody cuts a post)'), fit.bleed === (name === 'mm'));
      await shot(mobile, 'dialog-' + name);
      if (name === 'mm') { await mobile.keyboard.press('Escape'); await mobile.waitForSelector('dialog.dt-downloaddlg', { state: 'detached' }); }
    }
    got = await save(mobile, 'beitrag');
    check('phone: the file of a design of 1080 x 1350 px has a page of 810 x 1012.5 pt', got.name === 'PDF-Check Beitrag.pdf' && boxIs(got.pdf.pages[0].media, 0, 0, 810, 1012.5) && got.pdf.pages[0].text.includes('Hallo Welt'), JSON.stringify(got.pdf.pages[0].media));
    await phone.close();

    // ------------------------------------------------------------------------------------------------ 6. eight templates
    await E.openDesigner(page, base, id);
    for (const slug of TEMPLATES) {
      const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/MatCan/Demo/templates', slug + '.json'), 'utf8')).document;
      const file = Buffer.from(await page.evaluate(async d => {
        const D = window.DtDesigner;
        const blob = await window.DtPdf.fromDesign(d, null, { title: 'Vorlage', lang: 'de', fonts: D.app.fonts, icon: D.icons.body, assetUrl: key => D.app.assetUrl(key) || '/media/' + key });
        return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); });
      }, doc), 'base64');
      fs.writeFileSync(path.join(outDir, 'vorlage-' + slug + '.pdf'), file);
      const pdf = readPdf(file);
      const perUnit = doc.unit === 'px' ? 0.75 : MM;
      const missing = [];
      const plain = s => s.replace(/\s+/g, '').toLowerCase();
      doc.pages.forEach((p, i) => {
        const found = pdf.pages[i] ? plain(pdf.pages[i].text) : '';
        const visit = e => {
          if (e.hidden || e.opacity === 0) { return; }
          if (e.type === 'text' && !/\{\{/.test(e.text)) { e.text.split(/\s+/).filter(w => /^[\p{L}\d]+$/u.test(w)).forEach(w => { if (!found.includes(plain(w))) { missing.push(w); } }); }
          (e.children || []).forEach(visit);
        };
        p.elements.forEach(visit);
      });
      const bitmaps = pdf.pages.reduce((n, p) => n + p.images.length, 0);
      check('template ' + slug + ': size, words, vectors, ' + Math.round(file.length / 1024) + ' KB',
        pdf.problems.length === 0 && pdf.pages.length === doc.pages.length && pdf.pages.every(p => boxIs(p.media, 0, 0, doc.width * perUnit, doc.height * perUnit)) && missing.length === 0
          && bitmaps === (slug === 'etikett-rund-stempel' ? 1 : 0) /* its two stars: Montserrat has none */ && file.length < 100000, pdf.problems.concat(missing).join(' ') + ' bitmaps: ' + bitmaps);
    }
  } catch (e) {
    check('the check ran to its end', false, String(e && e.stack ? e.stack : e).slice(0, 600));
  } finally {
    if (page && made.length) { await postJson(page, '/api/items/trash', { items: made.map(i => ({ kind: 'design', id: i })) }).catch(() => {}); }
    await browser.close();
  }
  check('no console errors, no violation of the content security policy', problems.length === 0, problems.slice(0, 5).join(' | '));
  let failed = 0;
  for (const r of results) { if (!r.ok) { failed++; } console.log(`${r.ok ? 'OK  ' : 'FAIL'}  ${r.name}${r.ok || r.detail === undefined ? '' : '   [' + String(r.detail).slice(0, 700) + ']'}`); }
  console.log(`\n${results.length - failed} of ${results.length} checks passed (files and screenshots in ${outDir})`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
