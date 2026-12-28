/* MatCan editor, part 12: the Datei menu and what is behind it - Neues Design, Kopie erstellen, Größe ändern (formats of /api/formats or a custom size, optionally scaling the
   content through /api/designs/{id}/resize), Exportieren (.dtx.json), Eigenschaften, Verlauf - and the dialog "Herunterladen": PNG, JPG and SVG are one file per page, several as one ZIP made
   by DtEngine.zip; a PDF is ONE file with all chosen pages (js/dt-pdf.js), for a design in mm also with bleed and crop marks. "Drucken" (top bar, Datei menu) opens the print view of the run page. Leaving the editor for another page saves first (D.file.leave). */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var app;
  var formats = null;

  function loadFormats() {
    if (formats) { return Promise.resolve(formats); }
    return D.request('GET', '/api/formats').then(function (res) { formats = res.ok && Array.isArray(res.data) ? res.data : []; return formats; }, function () { formats = []; return formats; });
  }

  function safeName(text) {
    var n = String(text || say('Design')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').replace(/[ .]+$/g, '').trim();
    return n || say('Design');
  }

  /** Saves, then goes to another page (a link of the menu): nothing of the work is lost. */
  function leave(url) {
    D.save.flush().then(function (ok) { if (ok !== false) { D.save.leaveTo(url); } });
  }

  function sizeText(w, h, unit) { return String(D.round(w, 2)).replace('.', DtText.point) + ' × ' + String(D.round(h, 2)).replace('.', DtText.point) + ' ' + D.unitLabel(unit); }

  // ================================================================================================ the format chooser (Neues Design, Größe ändern)

  /** Builds the chooser into `host`: a list of the formats and the fields of a custom size. Returns { value() -> {width, height, unit, key} | null, onChange }. */
  function formatChooser(host, initial, list) {
    var state = { key: initial.key || 'custom', width: initial.width, height: initial.height, unit: initial.unit };
    var listbox = D.el('div', { class: 'dt-fmtlist', role: 'radiogroup', 'aria-label': say('Format') });
    var width = D.ui.number({ value: state.width, min: 0.1, max: 100000, step: 1, digits: 2, label: say('Breite'), onInput: function (v) { state.width = v; state.key = 'custom'; mark(); changed(); } });
    var height = D.ui.number({ value: state.height, min: 0.1, max: 100000, step: 1, digits: 2, label: say('Höhe'), onInput: function (v) { state.height = v; state.key = 'custom'; mark(); changed(); } });
    var unit = D.ui.select({ label: say('Einheit'), value: state.unit, items: [['mm', say('Millimeter (mm)')], ['px', say('Pixel (px)')]], onChange: function (v) { state.unit = v; state.key = 'custom'; mark(); changed(); } });
    var handlers = [];
    var changed = function () { handlers.forEach(function (fn) { fn(); }); };
    var buttons = [];
    var mark = function () {
      buttons.forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-key') === state.key)); });
    };
    var groups = new Map();
    list.forEach(function (f) {
      if (f.custom) { return; }
      var g = f.group || say('Weitere');
      if (!groups.has(g)) { groups.set(g, []); }
      groups.get(g).push(f);
    });
    groups.forEach(function (items, name) {
      listbox.appendChild(D.el('h4', { class: 'dt-fmtlist__group', text: say(name) }));
      var row = D.el('div', { class: 'dt-fmtlist__row' });
      items.forEach(function (f) {
        var b = D.el('button', { type: 'button', class: 'dt-format', role: 'radio', 'aria-checked': 'false', 'data-key': f.key, title: say(f.name) });
        b.appendChild(D.icon(String(f.icon || 'square').replace(/^dt:/, ''), 'dt-format__icon'));
        b.appendChild(D.el('span', { class: 'dt-format__name', text: say(f.title || f.name) }));
        b.appendChild(D.el('span', { class: 'dt-format__size', text: sizeText(f.width, f.height, f.unit) }));
        b.addEventListener('click', function () {
          state.key = f.key; state.width = f.width; state.height = f.height; state.unit = f.unit;
          width.set(f.width); height.set(f.height); unit.set(f.unit);
          mark(); changed();
        });
        buttons.push(b);
        row.appendChild(b);
      });
      listbox.appendChild(row);
    });
    D.ui.tell(listbox, {
      kind: 'pick', title: say('Format'), label: say('Format'), placeholder: say('Format suchen'), options: list.filter(function (f) { return !f.custom; }).map(function (f) { return { value: f.key, text: say(f.title || f.name), detail: sizeText(f.width, f.height, f.unit), group: say(f.group || say('Weitere')), icon: String(f.icon || 'square').replace(/^dt:/, '') }; }),
      value: function () { return state.key; }, fill: function (key) { var b = buttons.find(function (x) { return x.getAttribute('data-key') === key; }); if (b) { b.click(); } },
    });
    width.el._ui.pair = height.el._ui.pair = true;
    host.appendChild(listbox);
    host.appendChild(D.el('h4', { class: 'dt-fmtlist__group', text: say('Eigene Größe') }));
    host.appendChild(D.el('div', { class: 'dt-grid3' }, [D.ui.field(say('Breite'), width.el), D.ui.field(say('Höhe'), height.el), D.ui.field(say('Einheit'), unit.el)]));
    mark();
    return {
      value: function () { return state.width > 0 && state.height > 0 ? { width: state.width, height: state.height, unit: state.unit, key: state.key } : null; },
      onChange: function (fn) { handlers.push(fn); },
    };
  }

  // ================================================================================================ Größe ändern

  function resizeDialog() {
    if (!app.editable()) { return Promise.resolve(); }
    return loadFormats().then(function (list) {
      var doc = app.doc;
      var match = list.find(function (f) { return !f.custom && f.unit === doc.unit && Math.abs(f.width - doc.width) < 0.01 && Math.abs(f.height - doc.height) < 0.01; });
      var chooser = null;
      var scale = null;
      var summary = null;
      return D.dialog.show({
        title: say('Größe ändern'), icon: 'scaling', size: 'lg', className: 'dt-resizedlg',
        body: function (body) {
          body.appendChild(D.el('p', { class: 'mat-muted', text: say('Jetzt: {0}. Wähle ein Format oder gib eine eigene Größe ein.', sizeText(doc.width, doc.height, doc.unit)) }));
          chooser = formatChooser(body, { key: match ? match.key : 'custom', width: doc.width, height: doc.height, unit: doc.unit }, list);
          scale = D.ui.switchBox({ label: say('Inhalt mitskalieren'), value: true, onChange: function () { } });
          summary = D.ui.note(D.el('p', { class: 'dt-hint' }), 'summary');
          body.appendChild(D.el('div', { class: 'dt-resize__opts' }, [scale.el, summary]));
          var sync = function () {
            var v = chooser.value();
            summary.textContent = v ? say('Neue Größe: {0}. Mit „Inhalt mitskalieren“ wachsen oder schrumpfen Texte und Bilder mit.', sizeText(v.width, v.height, v.unit)) : say('Bitte gib eine Breite und eine Höhe ein.');
          };
          chooser.onChange(sync);
          sync();
        },
        buttons: [
          { label: say('Größe ändern'), kind: 'primary', value: 'ok', onClick: function (api) {
            var v = chooser.value();
            if (!v) { return false; }
            api.button('ok').disabled = true;
            applyResize(v, scale.el.querySelector('input').checked).then(function () { api.close('ok'); }, function () { api.button('ok').disabled = false; });
            return false;
          } },
          { label: say('Abbrechen'), kind: 'secondary', value: 'cancel' },
        ],
      });
    });
  }

  /** Saves, then asks the server to change the format (and scale the content); the answer replaces the document (one undo step). */
  function applyResize(v, scaleContent) {
    // force: the save also notices that somebody else has changed the design meanwhile (an unchanged document writes nothing on the server)
    return D.save.flush({ force: true }).then(function (ok) {
      if (ok === false) { D.toast(say('Speichere zuerst die Änderungen (Verbindung prüfen).'), 'warning'); return Promise.reject(new Error('save')); }
      return D.request('POST', '/api/designs/' + app.id + '/resize', { width: v.width, height: v.height, unit: v.unit, scale: !!scaleContent });
    }).then(function (res) {
      if (!res.ok) { D.toast((res.data && res.data.error) || say('Die Größe konnte nicht geändert werden.'), 'danger'); return Promise.reject(new Error('resize')); }
      var next = window.DtEngine.normalize(res.data.document);
      app.baseRevision = res.data.revision;
      app.revision = res.data.revision;
      app.edit(function (doc) {
        doc.width = next.width; doc.height = next.height; doc.unit = next.unit; doc.pages = next.pages; doc.fields = next.fields; doc.dpi = next.dpi;
      }, { structure: true, reason: 'resize' });
      app.dirty = false;
      app.setSaveState('saved');
      app.sel = [];
      app.emit('selection');
      app.emit('pages');
      app.fitMode = true;
      D.canvas.fit();
      D.toast(say('Die Größe ist jetzt {0}.', sizeText(next.width, next.height, next.unit)), 'success');
      return true;
    });
  }

  // ================================================================================================ Neues Design

  function newDesignDialog() {
    return loadFormats().then(function (list) {
      var chooser = null;
      return D.dialog.show({
        title: say('Neues Design'), icon: 'file-plus', size: 'lg', className: 'dt-resizedlg',
        body: function (body) {
          body.appendChild(D.el('p', { class: 'mat-muted', text: say('Wähle ein Format. Dein jetziges Design bleibt gespeichert.') }));
          chooser = formatChooser(body, { key: 'label-150x100', width: 150, height: 100, unit: 'mm' }, list);
        },
        buttons: [
          { label: say('Design erstellen'), kind: 'primary', value: 'ok', onClick: function (api) {
            var v = chooser.value();
            if (!v) { return false; }
            api.button('ok').disabled = true;
            D.save.flush().then(function () {
              return D.request('POST', '/api/designs', v.key !== 'custom' ? { preset: v.key } : { width: v.width, height: v.height, unit: v.unit });
            }).then(function (res) {
              if (res.ok && res.data && res.data.url) { D.save.leaveTo(res.data.url); return; }
              D.toast((res.data && res.data.error) || say('Das Design konnte nicht angelegt werden.'), 'danger');
              api.button('ok').disabled = false;
            }, function () { D.toast(say('Keine Verbindung.'), 'warning'); api.button('ok').disabled = false; });
            return false;
          } },
          { label: say('Abbrechen'), kind: 'secondary', value: 'cancel' },
        ],
      });
    });
  }

  function makeCopy() {
    D.save.flush().then(function () {
      return D.request('POST', '/api/designs/' + app.id + '/copy', { document: app.doc });
    }).then(function (res) {
      if (res.ok && res.data && res.data.id) { D.toast(say('Die Kopie „{0}“ ist angelegt. Sie wird geöffnet.', res.data.name), 'success'); setTimeout(function () { D.save.leaveTo('/Designs/' + res.data.id + '/Designer'); }, 500); return; }
      D.toast((res.data && res.data.error) || say('Die Kopie konnte nicht angelegt werden.'), 'danger');
    }, function () { D.toast(say('Keine Verbindung: Die Kopie konnte nicht angelegt werden.'), 'warning'); });
  }

  // ================================================================================================ Drucken and the print view

  /** Saves what is not saved yet and opens the print view (the run page of a single print) with the values of the preview; "Zurück" there leads back to the editor (from=editor). */
  function print() {
    if (!navigator.onLine) { D.toast(say('Zum Drucken brauchst du eine Verbindung.'), 'warning'); return Promise.resolve(); }
    // force: the print shows the stored design, so the server says whether somebody else has changed it meanwhile (an unchanged document writes nothing there)
    return D.save.flush({ force: true }).then(function (ok) {
      if (ok === false) { D.toast(say('Zum Drucken muss das Design gespeichert sein.'), 'warning'); return; }
      var body = { designId: app.id, values: app.computeValues(), copies: 1, mode: 'single', sheetLayoutId: null, cropMarks: false, scale: 'fit', startPosition: 1, format: 'print', dpi: app.doc.dpi, fileNamePattern: '{Design}-{Nr}' };
      var token = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      try { sessionStorage.setItem('dt-adhoc-' + token, JSON.stringify(body)); } catch (e) { D.toast(say('Der Browser erlaubt es nicht, die Werte zu merken.'), 'danger'); return; }
      D.save.leaveTo('/Outputs/Run?design=' + app.id + '&adhoc=' + token + '&from=editor');
    });
  }

  // ================================================================================================ Herunterladen

  function triggerDownload(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = D.el('a', { href: url, download: name, class: 'mat-sr-only' });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 15000);
  }

  var FORMAT_INFO = {
    png: { label: 'PNG', hint: say('Verlustfrei, auch mit durchsichtigem Hintergrund. Gut für Bildschirm und Druck.'), ext: 'png' },
    jpeg: { label: 'JPG', hint: say('Kleinere Dateien, ohne Transparenz. Gut für Fotos und zum Teilen.'), ext: 'jpg' },
    pdf: { label: 'PDF', hint: say('Scharf in jeder Größe, alle Seiten in einer Datei. Gut zum Drucken und Verschicken.'), single: say('Scharf in jeder Größe. Gut zum Drucken und Verschicken.'), ext: 'pdf' },
    svg: { label: 'SVG', hint: say('Vektorgrafik: scharf in jeder Größe, Schriften und Bilder sind eingebettet.'), ext: 'svg' },
  };
  var BLEED_MM = 3;
  var FORMAT_MEMORY = 'dt-download-format';

  /** What was downloaded last on this device; the first time PDF for a design in mm (it is printed), PNG for one in pixels (it goes to a screen). */
  function startFormat() {
    var last = null;
    try { last = localStorage.getItem(FORMAT_MEMORY); } catch (e) { /* no storage */ }
    return Object.prototype.hasOwnProperty.call(FORMAT_INFO, last) ? last : (app.doc.unit === 'px' ? 'png' : 'pdf');
  }

  function downloadDialog() {
    var doc = app.doc;
    var pages = doc.pages;
    var multi = pages.length > 1;
    var opts = { format: startFormat(), pages: multi ? 'all' : 'current', chosen: pages.map(function (p, i) { return i === app.pageIndex; }), sizeMode: doc.unit === 'px' ? 'scale' : 'dpi', scale: 1, dpi: doc.dpi || 300, transparent: false, bleed: false };
    var refs = {};
    var preload = function () { if (opts.format === 'pdf') { window.DtPdf.preload(); } };   // the font reader is loaded while the person looks at the choices
    var pixelSize = function () {
      var inch = window.DtEngine.unitToInch(doc.width, doc.unit);
      var inchH = window.DtEngine.unitToInch(doc.height, doc.unit);
      var dpi = opts.sizeMode === 'scale' ? 96 * opts.scale : opts.dpi;
      return { w: Math.round(inch * dpi), h: Math.round(inchH * dpi), dpi: dpi };
    };
    var selectedPages = function () {
      if (opts.pages === 'current') { return [app.pageIndex]; }
      if (opts.pages === 'choice') { return pages.map(function (p, i) { return i; }).filter(function (i) { return opts.chosen[i]; }); }
      return pages.map(function (p, i) { return i; });
    };
    var sync = function () {
      var info = FORMAT_INFO[opts.format];
      refs.hint.textContent = !multi && info.single ? info.single : info.hint;
      var raster = opts.format === 'png' || opts.format === 'jpeg';
      refs.sizeBox.hidden = !raster;
      refs.pagesBox.hidden = !multi;
      refs.transparentBox.hidden = opts.format !== 'png';
      refs.bleedBox.hidden = opts.format !== 'pdf' || doc.unit !== 'mm'; // a design in pixels is for the screen: nobody cuts it
      refs.choiceBox.hidden = opts.pages !== 'choice' || !multi;
      var px = pixelSize();
      refs.scaleRow.hidden = opts.sizeMode !== 'scale';
      refs.dpiRow.hidden = opts.sizeMode !== 'dpi';
      refs.pixels.textContent = say('Ergebnis: {0} × {1} px{2}', px.w, px.h, px.w > 16000 || px.h > 16000 ? say(' – zu groß, wähle eine kleinere Größe') : '');
      var n = selectedPages().length;
      var button = refs.button();
      button.querySelector('span').textContent = n > 1 && opts.format !== 'pdf' ? say('Herunterladen (ZIP)') : say('Herunterladen');
      button.disabled = n === 0 || (raster && (px.w > 16000 || px.h > 16000));
      D.$$('[data-fmt]', refs.formats).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-fmt') === opts.format)); });
      D.$$('[data-pages]', refs.pagesBox).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-pages') === opts.pages)); });
      D.$$('[data-size]', refs.sizeBox).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-size') === opts.sizeMode)); });
      D.$$('[data-scale]', refs.scaleRow).forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-scale')) === opts.scale)); });
    };

    return D.dialog.show({
      title: say('Herunterladen'), icon: 'download', size: 'lg', className: 'dt-downloaddlg',
      body: function (body, api) {
        refs.button = function () { return api.button('go'); };
        // format
        refs.formats = D.el('div', { class: 'dt-dl__formats', role: 'radiogroup', 'aria-label': say('Dateityp') });
        ['png', 'jpeg', 'pdf', 'svg'].forEach(function (f) {
          var b = D.el('button', { type: 'button', class: 'dt-dl__format', role: 'radio', 'data-fmt': f, 'aria-checked': 'false' }, [D.icon(f === 'pdf' ? 'file-text' : (f === 'svg' ? 'shapes' : 'file-image')), D.el('strong', { text: FORMAT_INFO[f].label })]);
          b.addEventListener('click', function () { opts.format = f; preload(); sync(); });
          refs.formats.appendChild(b);
        });
        preload();
        D.ui.tell(refs.formats, { kind: 'choice', title: say('Dateityp'), options: ['png', 'jpeg', 'pdf', 'svg'].map(function (f) { return { value: f, text: FORMAT_INFO[f].label, icon: f === 'pdf' ? 'file-text' : (f === 'svg' ? 'shapes' : 'file-image') }; }), value: function () { return opts.format; }, fill: function (v) { opts.format = v; preload(); sync(); } });
        refs.hint = D.ui.note(D.el('p', { class: 'dt-hint dt-dl__hint' }), 'hint');
        body.appendChild(D.ui.field(say('Dateityp'), refs.formats));
        body.appendChild(refs.hint);

        // pages
        refs.pagesBox = D.el('div', { class: 'dt-f' });
        refs.pagesBox.appendChild(D.el('span', { class: 'dt-f__label', text: say('Seiten') }));
        var seg = D.el('div', { class: 'mat-seg dt-seg', role: 'group', 'aria-label': say('Seiten') });
        [['all', say('Alle Seiten ({0})', pages.length)], ['current', say('Diese Seite')], ['choice', say('Auswahl')]].forEach(function (p) {
          var b = D.el('button', { type: 'button', class: 'mat-seg__btn', 'data-pages': p[0], 'aria-pressed': 'false', text: p[1] });
          b.addEventListener('click', function () { opts.pages = p[0]; sync(); });
          seg.appendChild(b);
        });
        D.ui.tell(seg, { kind: 'choice', title: say('Seiten'), label: say('Seiten'), options: [['all', say('Alle Seiten ({0})', pages.length)], ['current', say('Diese Seite')], ['choice', say('Auswahl')]].map(function (p) { return { value: p[0], text: p[1] }; }), value: function () { return opts.pages; }, fill: function (v) { opts.pages = v; sync(); } });
        refs.pagesBox.appendChild(seg);
        body.appendChild(refs.pagesBox);
        refs.choiceBox = D.el('div', { class: 'dt-dl__choice', role: 'group', 'aria-label': say('Seiten auswählen') });
        pages.forEach(function (p, i) {
          var cb = D.el('input', { type: 'checkbox', 'data-page': i });
          cb.checked = opts.chosen[i];
          cb.addEventListener('change', function () { opts.chosen[i] = cb.checked; sync(); });
          var name = say('Seite {0}{1}', i + 1, p.name ? ' · ' + p.name : '');
          refs.choiceBox.appendChild(D.ui.tell(D.el('label', { class: 'dt-dl__page' }, [cb, D.el('span', { text: name })]), { kind: 'toggle', label: name, pair: true, value: function () { return cb.checked; }, fill: function (v) { cb.checked = opts.chosen[i] = !!v; sync(); } }));
        });
        body.appendChild(refs.choiceBox);

        // size
        refs.sizeBox = D.el('div', { class: 'dt-f' });
        refs.sizeBox.appendChild(D.el('span', { class: 'dt-f__label', text: say('Größe') }));
        var sizeSeg = D.el('div', { class: 'mat-seg dt-seg', role: 'group', 'aria-label': say('Größe festlegen durch') });
        [['scale', say('Faktor')], ['dpi', say('Auflösung (dpi)')]].forEach(function (m) {
          var b = D.el('button', { type: 'button', class: 'mat-seg__btn', 'data-size': m[0], 'aria-pressed': 'false', text: m[1] });
          b.addEventListener('click', function () { opts.sizeMode = m[0]; sync(); });
          sizeSeg.appendChild(b);
        });
        D.ui.tell(sizeSeg, { kind: 'choice', title: say('Größe'), label: say('Größe'), options: [['scale', say('Faktor')], ['dpi', say('Auflösung (dpi)')]].map(function (m) { return { value: m[0], text: m[1] }; }), value: function () { return opts.sizeMode; }, fill: function (v) { opts.sizeMode = v; sync(); } });
        refs.sizeBox.appendChild(sizeSeg);
        refs.scaleRow = D.el('div', { class: 'mat-seg dt-seg dt-dl__scale', role: 'group', 'aria-label': say('Faktor') });
        [1, 2, 3, 4].forEach(function (s) {
          var b = D.el('button', { type: 'button', class: 'mat-seg__btn', 'data-scale': s, 'aria-pressed': 'false', text: '×' + s });
          b.addEventListener('click', function () { opts.scale = s; sync(); });
          refs.scaleRow.appendChild(b);
        });
        D.ui.tell(refs.scaleRow, { kind: 'choice', title: say('Faktor'), options: [1, 2, 3, 4].map(function (s) { return { value: String(s), text: '×' + s }; }), value: function () { return String(opts.scale); }, fill: function (v) { opts.scale = Number(v); sync(); } });
        var dpiNumber = D.ui.number({ value: opts.dpi, min: 72, max: 1200, step: 10, digits: 0, suffix: 'dpi', label: say('Auflösung in dpi'), onInput: function (v) { opts.dpi = Math.round(v); sync(); } });
        refs.dpiRow = D.el('div', { class: 'dt-dl__dpi' }, dpiNumber.el);
        refs.pixels = D.ui.note(D.el('p', { class: 'dt-hint dt-dl__pixels', role: 'status' }), 'pixels');
        refs.sizeBox.appendChild(refs.scaleRow);
        refs.sizeBox.appendChild(refs.dpiRow);
        refs.sizeBox.appendChild(refs.pixels);
        body.appendChild(refs.sizeBox);

        refs.transparentBox = D.ui.switchBox({ label: say('Transparenter Hintergrund'), value: false, onChange: function (v) { opts.transparent = v; } });
        refs.transparentBox = refs.transparentBox.el;
        body.appendChild(refs.transparentBox);
        refs.bleedBox = D.ui.switchBox({ label: say('{0} mm Beschnitt mit Schnittmarken', BLEED_MM), value: false, onChange: function (v) { opts.bleed = v; } }).el;
        body.appendChild(refs.bleedBox);
        refs.status = D.ui.note(D.el('p', { class: 'dt-hint dt-dl__status', role: 'status', 'aria-live': 'polite', hidden: true }), 'status');
        body.appendChild(refs.status);
        sync();
      },
      buttons: [
        { label: say('Herunterladen'), kind: 'primary', value: 'go', icon: 'download', onClick: function (api) { run(api, opts, selectedPages(), refs); return false; } },
        { label: say('Abbrechen'), kind: 'secondary', value: 'cancel' },
      ],
    });
  }

  function run(api, opts, pageList, refs) {
    var doc = app.doc;
    var button = api.button('go');
    button.disabled = true;
    try { localStorage.setItem(FORMAT_MEMORY, opts.format); } catch (e) { /* no storage */ }
    var values = app.computeValues();
    var common = { assetUrl: app.assetUrl, fonts: app.fonts, icon: D.icons.body };
    var info = FORMAT_INFO[opts.format];
    var base = safeName(app.name || say('Design'));
    var files = [];
    var px = (function () { var dpi = opts.sizeMode === 'scale' ? 96 * opts.scale : opts.dpi; return dpi; })();
    refs.status.hidden = false;
    var step = Promise.resolve();
    if (opts.format === 'pdf') {
      step = window.DtPdf.fromDesign(doc, values, Object.assign({
        pages: pageList, title: app.name, lang: 'de', bleed: opts.bleed && doc.unit === 'mm' ? BLEED_MM : 0,
        onPage: function (n, total) { refs.status.textContent = say('Seite {0} wird erstellt … ({1} von {2})', pageList[n] + 1, n + 1, total); },
      }, common)).then(function (blob) { files.push({ name: base + '.pdf', blob: blob }); });
    } else { pageList.forEach(function (index, n) {
      step = step.then(function () {
        refs.status.textContent = say('Seite {0} wird erstellt … ({1} von {2})', index + 1, n + 1, pageList.length);
        var name = base + (pageList.length > 1 || doc.pages.length > 1 ? '-' + (index + 1) : '') + '.' + info.ext;
        var o = Object.assign({ page: index }, common);
        var make;
        if (opts.format === 'svg') { make = window.DtEngine.toStandaloneSvg(doc, values, o).then(function (text) { return new Blob([text], { type: 'image/svg+xml;charset=utf-8' }); }); }
        else {
          o.dpi = px;
          o.format = opts.format;
          if (opts.format === 'png' && opts.transparent) { o.background = false; }
          make = window.DtEngine.rasterize(doc, values, o);
        }
        return make.then(function (blob) { files.push({ name: name, blob: blob }); });
      });
    }); }
    step.then(function () {
      if (files.length === 1) { triggerDownload(files[0].blob, files[0].name); return null; }
      refs.status.textContent = say('Die ZIP-Datei wird gepackt …');
      return window.DtEngine.zip(files).then(function (zip) { triggerDownload(zip, base + '.zip'); });
    }).then(function () {
      D.toast(files.length === 1 ? say('Die Datei wird heruntergeladen.') : say('Die ZIP-Datei mit {0} Dateien wird heruntergeladen.', files.length), 'success');
      api.close('done');
    }, function (err) {
      var message = err && /too large/i.test(String(err.message)) ? say('Das Bild wäre zu groß. Wähle eine kleinere Größe.')
        : opts.format === 'pdf' && !window.navigator.onLine ? say('Ohne Verbindung geht das PDF nur, wenn du schon einmal eins erstellt hast.') : say('Die Datei konnte nicht erstellt werden.');
      refs.status.textContent = message;
      D.toast(message, 'danger');
      button.disabled = false;
    });
  }

  // ================================================================================================ the Datei menu

  function fileMenuItems() {
    var ro = !app.editable();
    var RO = D.roText();
    return [
      { id: 'new', label: say('Neues Design …'), icon: 'file-plus', run: newDesignDialog, disabled: ro ? RO : false },
      // somebody who may only look makes their own copy in an area they choose (the dialog of designer.share.js); an editor copies the design next to the original
      { id: 'copy', label: say('Kopie erstellen'), icon: 'copy-plus', run: ro && D.share ? D.share.copyDialog : makeCopy, disabled: ro && !D.share ? RO : false },
      { id: 'size', label: say('Größe ändern …'), icon: 'scaling', run: resizeDialog, disabled: ro ? RO : false },
      { type: 'separator' },
      { id: 'download', label: say('Herunterladen …'), icon: 'download', run: downloadDialog },
      { id: 'print', label: say('Drucken'), icon: 'printer', run: print },
      { id: 'pass', label: say('Exportieren (.dtx.json)'), icon: 'file-down', run: function () { D.save.flush().then(function () { var a = D.el('a', { href: '/Designs/Edit/' + app.id + '?handler=Export', download: '', class: 'mat-sr-only' }); document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 1000); }); } },
      { id: 'credits', label: say('Bildnachweise …'), icon: 'images', run: function () { if (D.credits) { D.credits.open(); } } },
      { type: 'separator' },
      { id: 'properties', label: say('Eigenschaften'), icon: 'sliders-horizontal', run: function () { leave('/Designs/Edit/' + app.id); } },
      { id: 'history', label: say.of('history', 'Verlauf'), icon: 'file-clock', run: function () { leave('/Designs/Edit/' + app.id + '?tab=history'); } },
      { type: 'separator' },
      { id: 'keys', label: say('Tastenkürzel'), icon: 'keyboard', shortcut: '?', run: function () { D.shortcuts.dialog(); } },
    ];
  }

  function init(theApp, refs) {
    app = theApp;
    refs.fileButton.addEventListener('click', function () { D.menu.open(fileMenuItems(), { anchor: refs.fileButton }); });
    refs.downloadButton.addEventListener('click', downloadDialog);
    refs.printButton.addEventListener('click', print);
    deepLink();
  }

  /** ?download=1 ("Herunterladen" in the menu of a tile): the dialog opens as soon as the design is there. The address loses the word, so a reload does not ask again. */
  function deepLink() {
    var p = new URLSearchParams(window.location.search);
    if (!p.has('download')) { return; }
    p.delete('download');
    var rest = p.toString();
    window.history.replaceState(window.history.state, '', window.location.pathname + (rest ? '?' + rest : '') + window.location.hash);
    var waiting = true;
    app.on('doc', function () {
      if (!waiting) { return; }
      waiting = false;
      setTimeout(downloadDialog, 0);
    });
  }

  D.file = { init: init, resizeDialog: resizeDialog, downloadDialog: downloadDialog, print: print, newDesignDialog: newDesignDialog, makeCopy: makeCopy, leave: leave, menuItems: fileMenuItems, loadFormats: loadFormats };
})();
