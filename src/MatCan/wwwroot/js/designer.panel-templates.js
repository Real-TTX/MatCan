/* MatCan editor, part 8d: the panel "Vorlagen". The templates of /api/templates as tiles, one per FAMILY (the variants of one kind: small dots switch between them; a stored thumbnail, else the
   template drawn by the engine when the tile comes into view, three at a time), a search field (names, tags, description) and the compact filters Anlass and Format ("Passend zur Seite" keeps the
   templates of the size and the fold of the current page, or of its proportions when there is none of the size: the default while something fits, else "Alle Formate"; what the person chooses stays).
   A click in a design that is still blank (D.isBlankDoc) takes the whole template at once: all pages, fields and the fold, one undo step, no question. In a design with content it opens a dialog:
   "Aktuelle Seite ersetzen" (the first page of the template replaces the page you are on) or "Als neue Seite hinzufügen" (all pages of the template come after the current page). Both are one undo step;
   the fields of the template are added to the design. A template of another size or unit is scaled to fit and centred on the page (the dialog says so).
   A design that a click on a format just made opens with this panel (D.templates.startWith, called by the boot): "Leer beginnen" at the top is the other way and stays away for this design.
   D.templates = { list(), apply(template, mode), dialog(template), startWith(id, doc) }; the browser checks use them too. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var app = null;
  var templates = { list: null, loading: null, failed: false };
  var documents = new Map();
  var known = new Map();     // the templates the window of a program may ask a picture of
  var start = null;          // { id } while the design is one a click on a format just made: the panel offers "Leer beginnen"; null once the person took a way
  var taking = false;        // a template is on its way into the blank design (a double click must not ask for it twice)
  var chosenFormat = null;   // what the person chose in the filter Format ('' = all, '@page', a format); null = nothing yet. It outlives a rebuild of the panel.

  function loadList() {
    if (templates.list) { return Promise.resolve(templates.list); }
    if (!templates.loading) {
      templates.loading = D.request('GET', '/api/templates').then(function (res) {
        templates.list = res.ok && Array.isArray(res.data) ? res.data : [];
        templates.failed = !res.ok;
        return templates.list;
      }, function () { templates.failed = true; templates.list = []; return templates.list; });
    }
    return templates.loading;
  }

  /** The normalised document of a template (cached). */
  function loadDocument(t) {
    if (!documents.has(t.id)) {
      documents.set(t.id, D.request('GET', '/api/designs/' + t.id).then(function (res) {
        if (!res.ok) { documents.delete(t.id); throw new Error('HTTP ' + res.status); }
        return window.DtEngine.normalize(res.data.document);
      }, function (err) { documents.delete(t.id); throw err; }));
    }
    return documents.get(t.id);
  }

  /** Unit factor and fit scale for putting a page of another size onto the current page. */
  function templateScale(src, dst) {
    var u = src.unit === dst.unit ? 1 : (dst.unit === 'px' ? 96 / 25.4 : 25.4 / 96);
    var s = Math.min(dst.width / (src.width * u), dst.height / (src.height * u));
    if (Math.abs(s - 1) < 0.001) { s = 1; }
    return { u: u, s: s, G: u * s, dx: (dst.width - src.width * u * s) / 2, dy: (dst.height - src.height * u * s) / 2 };
  }

  /** The same sheet of paper (a flat one and a folded one of one size are two things). A template people made themselves does not say its fold. */
  function sameSize(t, doc) {
    return t.unit === doc.unit && Math.abs(t.width - doc.width) < 0.5 && Math.abs(t.height - doc.height) < 0.5 && sameFold(t, doc);
  }

  function sameFold(t, doc) { return !t.format || (t.fold || 'none') === (doc.fold || 'none'); }

  /** The proportions of the page and its fold: scaled it fills the page. */
  function sameShape(t, doc) {
    var a = t.width / t.height;
    var b = doc.width / doc.height;
    return Math.abs(a - b) / b < 0.03 && sameFold(t, doc);
  }

  /** The templates "passend zur Seite": those of its size first, and only those as long as nothing is on it (a business card begins with business cards, not with a price tag that happens to look alike). */
  function fitting(list, doc) {
    var exact = list.filter(function (t) { return sameSize(t, doc); });
    var alike = list.filter(function (t) { return !sameSize(t, doc) && sameShape(t, doc); });
    return D.isBlankDoc(doc) && exact.length ? exact : exact.concat(alike);
  }

  /**
   * A blank design becomes the template: every page, the fields and the fold, in one undo step. A template of the size of the page (or of its proportions: then it is scaled) keeps the size of the
   * design; one of another shape brings its own size along, because squeezing it into a page nobody has used yet helps nobody.
   */
  function takeWhole(t) {
    if (taking) { return Promise.resolve(false); }
    taking = true;
    return loadDocument(t).then(function (src) {
      taking = false;
      // something came onto the page while the template was loading: that is a design with content
      if (!D.isBlankDoc(app.doc)) { return templateDialog(t); }
      var shape = { width: src.width, height: src.height, fold: src.fold, format: 'x' };
      var keep = sameShape(shape, app.doc);
      var sc = keep ? templateScale(src, app.doc) : { G: 1, s: 1, dx: 0, dy: 0 };
      var done = app.edit(function (doc) {
        if (!keep) { doc.unit = src.unit; doc.width = src.width; doc.height = src.height; doc.dpi = src.dpi; }
        if (src.fold && src.fold !== 'none') { doc.fold = src.fold; } else { delete doc.fold; }
        doc.fields = D.clone(src.fields);
        doc.pages = D.clone(src.pages);
        doc.pages.forEach(function (p) {
          if (sc.G !== 1 || sc.s !== 1) { D.scaleNodes(p.elements, sc.G, sc.s); }
          if (sc.dx || sc.dy) { p.elements.forEach(function (n) { D.translate(n, sc.dx, sc.dy); }); }
        });
        app.pageIndex = 0;
        app.sel = [];
      }, { structure: true, reason: 'template' });
      if (!done) { return false; }
      app.emit('pages');
      app.emit('page');
      app.emit('selection');
      if (!keep) { D.toast(say('Dein Design hat jetzt das Format der Vorlage: {0}.', say(t.formatName || t.size)), 'success'); }
      return true;
    }, function () { taking = false; D.toast(say('Die Vorlage konnte nicht geladen werden (Verbindung prüfen).'), 'warning'); return false; });
  }

  // ---------------------------------------------------------------------------------------- a design that begins

  function startKey(id) { return 'dt-start-' + id; }

  /**
   * Called by the boot for a design that a click on a format just made: resolves true when the editor should open with this panel (there are templates of the format and the person has not said
   * "Leer beginnen" to this design before).
   */
  function startWith(id, doc) {
    var said = null;
    try { said = sessionStorage.getItem(startKey(id)); } catch (e) { said = null; }
    if (said || !D.isBlankDoc(doc)) { return Promise.resolve(false); }
    return loadList().then(function (list) {
      if (!fitting(list, doc).length) { return false; }
      start = { id: id };
      return true;
    });
  }

  /** "Leer beginnen": the templates step aside; with room for it the shapes and pictures to begin with take their place, on a small screen the page is in view. */
  function beginEmpty() {
    if (start) { try { sessionStorage.setItem(startKey(start.id), 'leer'); } catch (e) { /* the panel comes back after a reload */ } }
    start = null;
    if (D.layout('(min-width: 1024px)').matches) { D.panels.open('elements', false); } else { D.panels.close(); }
  }

  /** Applies the template: mode 'whole' = the blank design becomes it, 'replace' = its first page replaces the current page, 'add' = all its pages come after the current page. */
  function applyTemplate(t, mode) {
    if (mode === 'whole') { return takeWhole(t); }
    return loadDocument(t).then(function (src) {
      var pages = mode === 'replace' ? [src.pages[0]] : src.pages;
      if (mode === 'add' && app.doc.pages.length + pages.length > D.MAX_PAGES) { D.toast(say('Es passen höchstens {0} Seiten in ein Design.', D.MAX_PAGES), 'warning'); return false; }
      var sc = templateScale(src, app.doc);
      var makePageId = D.pageIdMaker(app.doc);
      var made = [];
      var nextId = D.idMaker(app.doc);
      pages.forEach(function (p) {
        var copy = D.clone(p);
        copy.id = makePageId();
        copy.elements = D.cloneNodes(copy.elements, nextId, 0, 0);
        if (sc.G !== 1 || sc.s !== 1) { D.scaleNodes(copy.elements, sc.G, sc.s); }
        if (sc.dx || sc.dy) { copy.elements.forEach(function (n) { D.translate(n, sc.dx, sc.dy); }); }
        made.push(copy);
      });
      var at = app.pageIndex;
      app.edit(function (doc) {
        src.fields.forEach(function (f) { if (!D.fieldByKey(doc, f.key)) { doc.fields.push(D.clone(f)); } });
        if (mode === 'replace') {
          var keep = doc.pages[at];
          made[0].id = keep.id;
          made[0].name = keep.name;
          doc.pages[at] = made[0];
        } else {
          doc.pages.splice.apply(doc.pages, [at + 1, 0].concat(made));
          app.pageIndex = at + 1;
        }
        app.sel = [];
      }, { structure: true, reason: 'template' });
      app.emit('pages');
      app.emit('page');
      app.emit('selection');
      D.toast(mode === 'replace' ? say('Die Vorlage ersetzt diese Seite.') : (made.length > 1 ? say('Die Vorlage ist als {0} neue Seiten da.', made.length) : say('Die Vorlage ist als neue Seite da.')), 'success');
      return true;
    }, function () { D.toast(say('Die Vorlage konnte nicht geladen werden (Verbindung prüfen).'), 'warning'); return false; });
  }

  // ---------------------------------------------------------------------------------------- previews

  var running = 0;
  var waiting = [];
  var LIMIT = 3;

  function pump() {
    while (running < LIMIT && waiting.length) {
      var job = waiting.shift();
      running++;
      job().then(function () { running--; pump(); }, function () { running--; pump(); });
    }
  }

  /** Draws the template into `box` with the engine (the box follows the aspect ratio through --dt-ar): 'front' = a tile (of a folded card its front), 'page' = the whole sheet. */
  function drawPreview(box, t, preview) {
    return loadDocument(t).then(function (doc) {
      var area = window.DtEngine.previewArea(doc, preview);
      box.style.setProperty('--dt-ar', area.w + ' / ' + area.h);
      return window.DtEngine.renderInto(box, doc, window.DtEngine.sampleValues(doc), {
        mode: 'output', preview: preview, assetUrl: app.assetUrl, fonts: app.fonts, icon: D.icons.body, idPrefix: 'tp' + t.id + '-' + Math.floor(Math.random() * 1e6) + '-',
      });
    }).then(function () { box.classList.add('is-ready'); }, function () { box.classList.add('is-failed'); box.appendChild(D.icon('layers')); });
  }

  function queuePreview(box, t) { waiting.push(function () { return drawPreview(box, t, 'front'); }); pump(); }

  // ---------------------------------------------------------------------------------------- the dialog

  function templateDialog(t) {
    return loadDocument(t).then(function (src) { return src; }, function () { return null; }).then(function (src) {
      if (!src) { D.toast(say('Die Vorlage konnte nicht geladen werden (Verbindung prüfen).'), 'warning'); return false; }
      var hasContent = app.elements().length > 0;
      var sc = templateScale(src, app.doc);
      var sizeNote = sc.G === 1 && sc.dx === 0 && sc.dy === 0 ? null : say('Die Vorlage ist {0}, deine Seite {1} × {2} {3}: sie wird passend skaliert und mittig platziert.', t.size, D.round(app.doc.width, 1), D.round(app.doc.height, 1), D.unitLabel(app.doc.unit));
      var pageNote = src.pages.length > 1 ? say('Die Vorlage hat {0} Seiten. „Als neue Seite hinzufügen“ fügt alle ein, „Aktuelle Seite ersetzen“ nimmt nur die erste.', src.pages.length) : null;
      return D.dialog.show({
        title: say('Vorlage „{0}“', t.name), icon: 'layout-template', size: 'lg', className: 'dt-tpldlg',
        body: function (body) {
          var box = D.ui.tell(D.el('div', { class: 'dt-tpldlg__preview' }), { kind: 'picture', title: t.name, value: function () { return 'sheet:' + t.id; } });
          body.appendChild(box);
          drawPreview(box, t, 'page');
          var text = D.el('div', { class: 'dt-tpldlg__text' });
          text.appendChild(D.el('p', { text: say('Wie möchtest du die Vorlage verwenden?') }));
          if (sizeNote) { text.appendChild(D.el('p', { class: 'mat-muted', text: sizeNote })); }
          if (pageNote) { text.appendChild(D.el('p', { class: 'mat-muted', text: pageNote })); }
          if (hasContent) { text.appendChild(D.el('p', { class: 'mat-muted', text: say('„Aktuelle Seite ersetzen“ löscht den Inhalt dieser Seite (mit Rückgängig holst du ihn zurück).') })); }
          body.appendChild(text);
          body.classList.add('dt-tpldlg__body');
        },
        buttons: [
          { label: say('Als neue Seite hinzufügen'), kind: 'primary', value: 'add' },
          { label: say('Aktuelle Seite ersetzen'), kind: 'secondary', value: 'replace' },
          { label: say('Abbrechen'), kind: 'secondary', value: 'cancel', spacer: true },
        ],
      }).then(function (v) { if (v === 'add' || v === 'replace') { return applyTemplate(t, v); } return false; });
    });
  }

  // ---------------------------------------------------------------------------------------- the panel

  D.panels.register({
    id: 'templates', title: say('Vorlagen'), label: say('Vorlagen'), icon: 'layout-template', order: 10,
    build: function (host, api) {
      app = api.app;
      var state = { q: '', occasion: '' };
      var search = D.el('input', { type: 'search', class: 'mat-input dt-psearch', placeholder: say('Vorlagen suchen'), 'aria-label': say('Vorlagen suchen'), autocomplete: 'off' });
      var occasionSelect = D.el('select', { class: 'mat-select dt-tplfilter', 'aria-label': say('Anlass'), 'data-filter': 'occasion' });
      var formatSelect = D.el('select', { class: 'mat-select dt-tplfilter', 'aria-label': say('Format'), 'data-filter': 'format' });
      var filters = D.el('div', { class: 'dt-tplfilters' }, [occasionSelect, formatSelect]);
      var empty = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary dt-tplstart', 'data-start-empty': '', hidden: true }, [D.icon('file-plus'), D.el('span', { text: say('Leer beginnen') })]);
      empty.addEventListener('click', beginEmpty);
      host.appendChild(empty);
      host.appendChild(D.el('div', { class: 'dt-pbar' }, [search, filters]));
      var grid = D.ui.tiles(D.el('div', { class: 'dt-tpl' }), { columns: 2, look: 'template', turns: true });
      host.appendChild(grid);
      var observer = null;
      var token = 0;

      /** The filter lists: the occasions and formats the templates have (with counts), the format "Passend zur Seite" first when something fits. */
      var drawFilters = function (list) {
        var occasions = [];
        var formats = [];
        list.forEach(function (t) {
          if (t.occasion && occasions.indexOf(t.occasion) < 0) { occasions.push(t.occasion); }
          if (t.format && !formats.some(function (f) { return f.key === t.format; })) { formats.push({ key: t.format, name: t.formatName || t.format }); }
        });
        filters.hidden = !occasions.length && !formats.length;
        D.empty(occasionSelect);
        occasionSelect.appendChild(D.el('option', { value: '', text: say('Alle Anlässe') }));
        occasions.forEach(function (o) { occasionSelect.appendChild(D.el('option', { value: o, text: say(o) })); });
        occasionSelect.value = state.occasion;
        D.empty(formatSelect);
        formatSelect.appendChild(D.el('option', { value: '', text: say('Alle Formate') }));
        formatSelect.appendChild(D.el('option', { value: '@page', text: say('Passend zur Seite') }));
        formats.forEach(function (f) { formatSelect.appendChild(D.el('option', { value: f.key, text: say(f.name) })); });
      };

      var pageKey = function () { return [app.doc.unit, app.doc.width, app.doc.height, app.doc.fold || 'none'].join('|'); };
      var showEmpty = function () { empty.hidden = !(start && app.editable() && D.isBlankDoc(app.doc)); };

      var matches = function (t, words, format) {
        if (state.occasion && t.occasion !== state.occasion) { return false; }
        if (format && format !== '@page' && t.format !== format) { return false; }
        if (!words.length) { return true; }
        var hay = D.fold([t.name, t.familyName || '', t.category || '', t.description || '', t.occasion || '', t.variant || '', (t.tags || []).join(' ')].join(' '));
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      };

      /** One cell per family: the first variant, small dots to switch to the others (a hover or click). */
      // style: 'variant' = one tile per variant, named after it; sameFormat: every tile has the size of the page, so none needs to say it
      var cell = function (variants, style, sameFormat) {
        var shown = 0;
        var boxes = {};
        var name = D.el('span', { class: 'dt-tpl__name' });
        var meta = D.el('span', { class: 'dt-tpl__meta' });
        var thumbHost = D.el('span', { class: 'dt-tpl__frame' });
        var item = D.el('button', { type: 'button', class: 'dt-tpl__item', disabled: !app.editable() }, [thumbHost, name, meta]);
        var dots = variants.length > 1 ? D.el('span', { class: 'dt-tpl__dots', role: 'group', 'aria-label': say('Varianten') }) : null;
        var wrap = D.el('div', { class: 'dt-tpl__cell', 'data-family': variants[0].family || '' }, dots ? [item, dots] : [item]);
        var makeBox = function (t) {
          var box = D.el('span', { class: 'dt-tpl__thumb', 'data-dt-preview': String(t.id) });
          box._template = t;
          if (t.thumbnailUrl) { box.appendChild(D.el('img', { src: t.thumbnailUrl, alt: '', loading: 'lazy', draggable: 'false' })); box.classList.add('is-ready'); }
          else if (observer) { observer.observe(box); } else { queuePreview(box, t); }
          return box;
        };
        var show = function (i) {
          shown = i;
          var t = variants[i];
          if (!boxes[t.id]) { boxes[t.id] = makeBox(t); thumbHost.appendChild(boxes[t.id]); }
          Object.keys(boxes).forEach(function (k) { boxes[k].hidden = Number(k) !== t.id; });
          item.setAttribute('data-template', String(t.id));
          item.setAttribute('title', t.name + ' (' + t.size + ')' + (variants.length > 1 ? say(', {0} Varianten', variants.length) : ''));
          var single = style === 'variant' && t.variant;
          name.textContent = single ? t.variant : t.familyName || t.name;
          meta.textContent = [single ? t.familyName : t.variant, sameFormat ? '' : say(t.formatName || t.size)].filter(Boolean).join(' · ') || t.size;
          if (dots) { Array.prototype.forEach.call(dots.children, function (d, k) { d.classList.toggle('is-active', k === i); d.setAttribute('aria-pressed', String(k === i)); }); }
        };
        if (dots) {
          variants.forEach(function (t, i) {
            var d = D.el('button', { type: 'button', class: 'dt-tpl__dot', 'aria-label': t.variant || (say('Variante {0}', i + 1)), title: t.variant || (say('Variante {0}', i + 1)), 'aria-pressed': 'false', 'data-variant-id': String(t.id) });
            d.addEventListener('click', function () { show(i); });
            d.addEventListener('mouseenter', function () { show(i); });
            dots.appendChild(d);
          });
        }
        item.addEventListener('click', function () {
          if (!D.isBlankDoc(app.doc)) { templateDialog(variants[shown]); return; }
          item.setAttribute('aria-busy', 'true');
          takeWhole(variants[shown]).then(function () { item.removeAttribute('aria-busy'); });
        });
        show(0);
        return D.ui.tile(wrap, function () {
          var t = variants[shown];
          var picture = function (v) { known.set(v.id, v); if (v.thumbnailUrl) { return D.mediaPicture({ key: 'template-' + v.id, url: v.thumbnailUrl }, 150); } return 'template:' + v.id; };
          return {
            key: 'template:' + (t.family || t.id) + (style === 'variant' ? ':' + t.id : ''), title: item.title, label: name.textContent, detail: meta.textContent, picture: picture(t), busy: item.hasAttribute('aria-busy'), current: shown,
            variants: variants.length > 1 ? variants.map(function (v, i) { return { key: String(v.id), title: v.variant || say('Variante {0}', i + 1), picture: picture(v) }; }) : null,
          };
        }, { off: function () { return item.disabled; }, press: function () { item.click(); }, turn: function (id) { var i = variants.findIndex(function (v) { return String(v.id) === id; }); if (i >= 0) { show(i); } } });
      };

      var drawnFor = '';
      var draw = function () {
        token++;
        drawnFor = pageKey();
        var blank = D.isBlankDoc(app.doc);
        showEmpty();
        if (observer) { observer.disconnect(); observer = null; }
        waiting = [];
        D.empty(grid);
        var list = templates.list;
        if (!list) { grid.appendChild(D.el('p', { class: 'dt-empty', text: say('Vorlagen werden geladen …') })); return; }
        var words = D.fold(state.q).split(/[ \t]+/).filter(Boolean);
        // nothing chosen: "Passend zur Seite", and all formats when none of the hits fits (the select always says which one it is)
        var format = chosenFormat === null ? '@page' : chosenFormat;
        var items = (format === '@page' ? fitting(list, app.doc) : list).filter(function (t) { return matches(t, words, format); });
        if (!items.length && chosenFormat === null) { format = ''; items = list.filter(function (t) { return matches(t, words, format); }); }
        formatSelect.value = format;
        if (!items.length) { grid.appendChild(D.el('p', { class: 'dt-empty', text: templates.failed ? say('Die Vorlagen konnten nicht geladen werden.') : (words.length || state.occasion || format ? say('Nichts gefunden.') : say('Es gibt noch keine Vorlagen. Markiere ein Design in den Eigenschaften als Vorlage.')) })); return; }
        if ('IntersectionObserver' in window) {
          observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) { if (entry.isIntersecting) { observer.unobserve(entry.target); var t = entry.target._template; if (t) { queuePreview(entry.target, t); } } });
          }, { rootMargin: '160px' });
        }
        var families = [];
        var byKey = {};
        items.forEach(function (t) {
          var key = t.family || ('t' + t.id);
          if (!byKey[key]) { byKey[key] = []; families.push(byKey[key]); }
          byKey[key].push(t);
        });
        // a handful is shown in full: one tile per variant says more than dots under a single picture
        var handful = blank && format === '@page' && !words.length && families.length <= 3;
        if (handful) { families = items.map(function (t) { return [t]; }); }
        var sameFormat = format === '@page' && items.every(function (t) { return sameSize(t, app.doc); });
        families.forEach(function (variants) { grid.appendChild(cell(variants, handful ? 'variant' : '', sameFormat)); });
        if (format === '@page' && chosenFormat === null) {
          var more = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm dt-tpl__all', 'data-all-formats': '' }, D.el('span', { text: say('Alle Formate zeigen') }));
          more.addEventListener('click', function () { chosenFormat = ''; draw(); formatSelect.focus(); });
          grid.appendChild(more);
        }
      };

      var timer = 0;
      search.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { state.q = search.value; draw(); }, 150); });
      occasionSelect.addEventListener('change', function () { state.occasion = occasionSelect.value; draw(); });
      formatSelect.addEventListener('change', function () { chosenFormat = formatSelect.value; draw(); });
      // another size or fold of the page: other templates fit
      api.on('doc', function () { showEmpty(); if (drawnFor !== pageKey() && (chosenFormat === null || chosenFormat === '@page')) { draw(); } });
      api.cleanup(function () { clearTimeout(timer); if (observer) { observer.disconnect(); } waiting = []; });
      api.on('readonly', function () { api.rebuild(); });
      filters.hidden = true;
      draw();
      loadList().then(function (list) { if (D.panels.current() === 'templates') { drawFilters(list); draw(); } });
    },
  });

  D.templates = {
    /** The document of a template the panel shows, for its picture in the window of a program. */
    sample: function (id) { return loadDocument(known.get(id)); },
    list: function () { return loadList(); },
    apply: function (t, mode) { app = app || D.app; return applyTemplate(t, mode); },
    dialog: function (t) { app = app || D.app; return templateDialog(t); },
    startWith: function (id, doc) { app = app || D.app; return startWith(id, doc); },
  };
})();
