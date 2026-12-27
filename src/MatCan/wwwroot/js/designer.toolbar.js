/* MatCan editor, part 7: the contextual toolbar above the canvas (#dt-ctx). It shows the controls of what is selected: text, image or frame, shape, line, icon, QR code and
   barcode, image strip, several nodes or a group, and - with nothing selected - the page (background, size). There is no permanent properties panel any more.
   Framework: D.toolbar.register(kind, build) where build(ctx) returns the list of controls (elements or the string 'sep'); a control is made with the helpers of ctx (ctx.button,
   ctx.popoverButton, ctx.colourButton ...) which register a refresh function: while the selection stays the same only the refreshers run (the toolbar never rebuilds under a
   finger that is typing). The toolbar is rebuilt when its signature (selection, types, locked, sources ...) changes. Kinds: page, text, image, strip, shape, line, icon, qr, barcode,
   group, multi. Later phases add controls to a kind with D.toolbar.extend(kind, fn(ctx, controls)).
   A builder only MAKES the controls; where they stand says the table PLACES by their labels: on the bar, or behind "Mehr". What does not fit goes into "Mehr" by itself (fit), so "Mehr" is always in
   sight. A phone gets one swiped row with words under the icons instead. Duplizieren, Löschen, Sperren, Gruppieren stand in the small bar at the element: designer.quickbar.js. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var app;
  var host;
  var inner;
  var row = null;           // the controls on the bar: a flex row, on a phone the one that is swiped
  var more = null;          // the panel of "Mehr"; its button is moreButton
  var moreButton = null;
  var parts = null;         // { bar: [elements in their order, separators too], leave: [who gives way first], fixed: [who always stands in "Mehr"] }
  var refit = false;        // a control became wider or narrower while the refreshers ran
  var phone = window.matchMedia('(max-width: 767px)');
  var ctx = null;
  var signature = '';
  var builders = {};
  var extensions = {};
  var override = null;      // a function (ctx) -> controls that replaces the toolbar (crop mode)
  var SIZES = [6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 96, 120, 144, 200];

  // ================================================================================================ where the controls stand

  /**
   * By the label of the control. bar = the order on the bar ('|' = a thin line); leave = who goes into "Mehr" when the bar is too narrow, the least important first (who is not named stays);
   * phone = the order of the swiped row, when it differs. A control that no list names always stands in "Mehr". A name without a control is skipped: "Ausrichten" is only there for several.
   */
  var PLACES = {
    page: {
      bar: [say('Hintergrundfarbe'), say('Hintergrundbild'), say('Hintergrundbild entfernen'), say('Einpassen'), '|', say('Falz (Klappkarte)'), say('Größe ändern')],
      leave: [say('Einpassen'), say('Hintergrundbild entfernen'), say('Falz (Klappkarte)'), say('Hintergrundbild'), say('Größe ändern')],
      phone: [say('Hintergrundfarbe'), say('Größe ändern'), say('Seite hinzufügen'), say('Hintergrundbild'), say('Einpassen'), say('Hintergrundbild entfernen'), say('Falz (Klappkarte)')],
    },
    text: {
      bar: [say('Schrift'), say('Schriftgröße'), say('Textfarbe'), say('Fett'), say('Kursiv'), say('Ausrichtung'), '|', say('Ausrichten'), say('Abstand'), say('Effekte'), say('Position')],
      leave: [say('Abstand'), say('Effekte'), say('Position'), say('Ausrichten'), say('Ausrichtung'), say('Kursiv'), say('Fett')],
      phone: [say('Text bearbeiten'), say('Schrift'), say('Schriftgröße'), say('Textfarbe'), say('Fett'), say('Kursiv'), say('Ausrichtung'), say('Ausrichten'), say('Effekte'), say('Abstand'), say('Position')],
    },
    image: { bar: [say('Bild wählen'), say('Bild ersetzen'), say('Zuschneiden'), say('Anpassen'), say('Form'), say('Rand'), '|', say('Ausrichten'), say('Position')], leave: [say('Rand'), say('Form'), say('Position'), say('Ausrichten'), say('Anpassen'), say('Zuschneiden')] },
    strip: { bar: [say('Plätze der Bildleiste'), say('Platz hinzufügen'), '|', say('Abstand und Ausrichtung'), say('Form'), say('Rand'), say('Position')], leave: [say('Rand'), say('Form'), say('Abstand und Ausrichtung'), say('Position'), say('Platz hinzufügen')] },
    shape: { bar: [say('Füllung'), say('Rand'), say('Form'), say('Ecken'), '|', say('Ausrichten'), say('Position')], leave: [say('Ecken'), say('Position'), say('Ausrichten'), say('Form'), say('Rand')] },
    line: { bar: [say('Linienfarbe'), say('Linienstärke und -art'), say('Linienenden'), '|', say('Ausrichten'), say('Position')], leave: [say('Position'), say('Ausrichten'), say('Linienenden'), say('Linienstärke und -art')] },
    icon: { bar: [say('Icon ersetzen'), say('Iconfarbe'), say('Strichstärke'), '|', say('Ausrichten'), say('Position')], leave: [say('Strichstärke'), say('Position'), say('Ausrichten'), say('Icon ersetzen')] },
    qr: { bar: [say('Inhalt des QR-Codes'), say('Meldung'), say('Farbe'), say('Hintergrund des Codes'), '|', say('Position')], leave: [say('Hintergrund des Codes'), say('Position'), say('Farbe')] },
    barcode: { bar: [say('Wert des Barcodes'), say('Meldung'), say('Format'), say('Farbe'), say('Hintergrund des Codes'), '|', say('Position')], leave: [say('Hintergrund des Codes'), say('Position'), say('Farbe'), say('Format')] },
    multi: { bar: [say('Ausrichten'), say('Verteilen'), '|', say('Position')], leave: [say('Position'), say('Verteilen')] },
  };
  PLACES.group = PLACES.multi;

  /** The short word of a control whose label is longer, or that has no word on the bar: it stands under the icon on a phone and beside it in "Mehr". */
  var WORDS = {};
  [[say('Schriftgröße'), say('Größe')], [say('Textfarbe'), say('Farbe')], [say('Text bearbeiten'), say('Bearbeiten')], [say('Platz hinzufügen'), say('Neuer Platz')], [say('Zahlen unter dem Code'), say('Zahlen zeigen')]].forEach(function (w) { WORDS[w[0]] = w[1]; });

  function keyOf(el) { return el.getAttribute('data-tool') || el.getAttribute('aria-label') || ''; }

  // ================================================================================================ the context of one build

  function kindOf(els) {
    if (!els.length) { return 'page'; }
    var types = els.map(function (e) { return e.type === 'shape' ? (e.shape === 'line' ? 'line' : 'shape') : e.type; });
    var same = types.every(function (t) { return t === types[0]; });
    if (els.length === 1) {
      var t = types[0];
      return t === 'imageStrip' ? 'strip' : t;
    }
    if (same && (types[0] === 'text' || types[0] === 'shape' || types[0] === 'line' || types[0] === 'icon')) { return types[0]; }
    if (same && types[0] === 'image') { return 'image'; }
    return 'multi';
  }

  function makeContext(els) {
    var ids = els.map(function (e) { return e.id; });
    var kind = kindOf(els);
    var ro = !app.editable();
    var allLocked = els.length > 0 && els.every(function (e) { return e.locked; });
    var c = {
      app: app, ids: ids, els: els, kind: kind, ro: ro, locked: allLocked, disabled: ro || allLocked, refreshers: [],
      first: function () { return ids.length ? app.element(ids[0]) : null; },
      refresh: function (fn) { c.refreshers.push(fn); return fn; },
    };

    /**
     * A toolbar button: options { icon, label, text (the word on the bar; without it the bar shows the icon only), title, onClick(anchor, event), pressed(), disabled, cls, always (works when locked),
     * chevron (it opens something), page (the page of the panel it opens, instead of onClick) }. What it opens belongs to the anchor: the button, or "Mehr" when the button stands in there.
     */
    c.button = function (o) {
      var b = D.el('button', { type: 'button', class: 'dt-tb' + (o.text ? ' dt-tb--text' : '') + (o.cls ? ' ' + o.cls : ''), title: o.title || o.label, 'aria-label': o.label || o.text, disabled: o.disabled || (c.disabled && !o.always) });
      if (o.icon) { b.appendChild(D.icon(o.icon)); }
      b.appendChild(D.el('span', { class: 'dt-tb__text', text: o.text || WORDS[o.label] || o.label }));
      if (o.chevron || o.build) { b.appendChild(D.icon('chevron-down', 'dt-tb__chev' + (o.chevron ? '' : ' is-quiet'))); }   // is-quiet: only "Mehr" shows that a panel opens, the bar has no room for it
      if (o.page) { b.setAttribute('data-page', o.page); }
      b.addEventListener('click', function (ev) { var anchor = leaveMore(b, !!o.pressed && !o.chevron); if (o.page) { D.panels.openPage(o.page); } else { o.onClick(anchor, ev); } });
      if (o.pressed) { var sync = function () { var on = o.pressed(); b.setAttribute('aria-pressed', on === 'mixed' ? on : String(!!on)); }; sync(); c.refresh(sync); }
      return b;
    };

    /** A button that opens a popover: build(el, api) fills it. */
    c.popoverButton = function (o) {
      var b = c.button(Object.assign({}, o, { onClick: function (btn) {
        D.popover.open(btn, o.build, { title: o.label, width: o.width, align: o.align });
      } }));
      b.setAttribute('aria-haspopup', 'dialog');
      b.setAttribute('aria-expanded', 'false');
      return b;
    };

    /** A colour button: the swatch shows the value. options: label, text, get(), apply(value, final), allowNone, glyph ('A' for text), icon; open(anchor) = something else than the colour picker opens. */
    c.colourButton = function (o) {
      var b = D.el('button', { type: 'button', class: 'dt-tb dt-tb--colour' + (o.text ? ' dt-tb--text' : '') + (o.cls ? ' ' + o.cls : ''), title: o.label, 'aria-label': o.label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', disabled: c.disabled });
      var chip = D.el('span', { class: 'dt-tb__swatch' });
      var iconWrap = D.el('span', { class: 'dt-tb__ic' });
      if (o.icon) { iconWrap.appendChild(D.icon(o.icon)); }
      if (o.glyph) { iconWrap.appendChild(D.el('span', { class: 'dt-tb__glyph', text: o.glyph })); }
      iconWrap.appendChild(chip);
      b.appendChild(iconWrap);
      b.appendChild(D.el('span', { class: 'dt-tb__text', text: o.text || WORDS[o.label] || o.label }));
      var sync = function () {
        var v = o.get();
        var none = v === null || v === undefined;
        chip.classList.toggle('is-none', none);
        if (typeof v === 'string') { chip.style.setProperty('--dt-swatch', v); chip.style.removeProperty('background-image'); }
        else if (v && typeof v === 'object' && v.stops) { chip.style.setProperty('--dt-swatch', 'transparent'); chip.style.setProperty('background-image', 'linear-gradient(' + v.angle + 'deg, ' + v.stops.map(function (s) { return s.color + ' ' + Math.round(s.offset * 100) + '%'; }).join(', ') + ')'); }
        else { chip.style.setProperty('--dt-swatch', 'transparent'); chip.style.removeProperty('background-image'); }
      };
      sync();
      c.refresh(sync);
      D.ui.tell(b, { kind: 'colour', value: o.get, glyph: o.glyph || null });
      b.addEventListener('click', function () {
        var anchor = leaveMore(b, false);
        if (o.open) { o.open(anchor); return; }
        D.colors.open(anchor, { title: o.label, get: o.get, allowNone: o.allowNone, noneLabel: o.noneLabel, allowGradient: o.allowGradient, onChange: function (v, final) { o.apply(v, final); } });
      });
      return b;
    };

    /**
     * "Rand": colour, width and more in one place. options: label, get(), apply(value, final), allowNone, noneLabel (the colour), colourLabel, title, kids(el) -> the controls below the colour.
     * The colour opens the picker in the place of the popover: there is one popover at a time.
     */
    c.borderButton = function (o) {
      var picker = null;
      return c.colourButton({ icon: 'square-dashed', text: o.text, label: o.label, get: o.get, open: function (anchor) {
        if (picker && D.popover.element() === picker) { D.popover.close(); }   // from the colour a press on "Rand" leads back to the width, it does not just close
        picker = null;
        D.popover.open(anchor, function (el) {
          var colour = D.ui.colour({ label: o.colourLabel, get: o.get, apply: o.apply, allowNone: o.allowNone, noneLabel: o.noneLabel, open: function () {
            D.popover.close();
            D.colors.open(anchor, { title: o.colourLabel, get: o.get, allowNone: o.allowNone, noneLabel: o.noneLabel, onChange: o.apply });
            picker = D.popover.element();
          } });
          el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: o.label }), D.ui.field(say('Farbe'), colour.el)].concat(o.kids(colour))));
        }, { title: o.label, width: 300 });
      } });
    };

    return c;
  }

  // ================================================================================================ shared patches and controls

  function applyProps(ids, patch, mergeKey, mergeMs) {
    app.setProps(ids, patch, { merge: mergeKey === false ? false : 'tb:' + (mergeKey || 'p') + ':' + ids.join(','), mergeMs: mergeMs || 1200 });
  }

  /** A patch for text elements that also makes the box taller when the new text style needs it (one undo step). */
  function textPatch(patchFn) {
    return function (e) { var p = patchFn(e); return D.canvas.textPatch(e, p); };
  }

  function nearest(list, target) { return list.reduce(function (best, w) { return Math.abs(w - target) < Math.abs(best - target) ? w : best; }, list[0]); }

  function opacityPopover(ctx0) {
    return ctx0.popoverButton({
      icon: 'blend', text: say('Transparenz'), label: say('Transparenz'), width: 260,
      build: function (el) {
        var read = function () { var e = ctx0.first(); return e ? Math.round((e.opacity === undefined ? 1 : e.opacity) * 100) : 100; };
        var slider = D.ui.slider({ min: 0, max: 100, step: 1, value: read(), suffix: '%', label: say('Transparenz'), onInput: function (v) { applyProps(ctx0.ids, { opacity: D.round(v / 100, 2) }, 'opacity'); } });
        el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Transparenz') }), D.el('p', { class: 'dt-hint', text: say('100 % ist voll sichtbar, 0 % unsichtbar.') }), slider.el]));
        var sync = function () { slider.set(read()); };
        app.on('doc', sync);
        el._cleanup = function () { app.off('doc', sync); };
      },
    });
  }

  /** What every element has: Transparenz and Position. (Sperren, Duplizieren, Löschen and the context menu stand in the bar at the element, designer.quickbar.js.) */
  function tail(ctx0) {
    return [opacityPopover(ctx0), ctx0.button({ icon: 'move', text: say('Position'), label: say('Position'), title: say('Position, Ausrichtung und Ebenen'), page: 'position' })];
  }

  // ================================================================================================ text

  function fontPopover(ctx0, btn) {
    var list;
    var showCurrent = function () {
      var item = D.$('.dt-fontlist__item[aria-selected="true"]', list);
      // only the list scrolls, never the page behind it; in a list that is not in the page yet nothing has a size, so this runs after the popover was opened
      if (item) { list.scrollTop = item.offsetTop - list.offsetTop - (list.clientHeight - item.offsetHeight) / 2; }
    };
    var opened = D.popover.open(btn, function (el, api) {
      el.classList.add('dt-fontpop');
      var search = D.el('input', { type: 'search', class: 'mat-input mat-input--sm', placeholder: say('Schrift suchen'), 'aria-label': say('Schrift suchen'), autocomplete: 'off', spellcheck: 'false' });
      list = D.el('ul', { class: 'dt-fontlist', role: 'listbox', 'aria-label': say('Schriften') });
      var weightsRow = D.el('div', { class: 'dt-fontpop__weights', role: 'group', 'aria-label': say('Schriftstärke') });
      var current = function () { var e = ctx0.first(); return e ? e.fontFamily : ''; };
      var inLibrary = function (family) { return app.fontIndex.some(function (f) { return f.family === family; }); };
      // the families of the design in the order they come up. Read once: a list that sorts itself anew with every font that is tried would jump away under the pointer
      var used = [];
      D.walkDoc(app.doc, function (e) { if ((e.type === 'text' || (e.type === 'barcode' && e.showText)) && used.indexOf(e.fontFamily) < 0 && inLibrary(e.fontFamily)) { used.push(e.fontFamily); } });
      var lazyFonts = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) { lazyFonts.unobserve(en.target); en.target.classList.add(en.target.getAttribute('data-ff')); } });
      }, { rootMargin: '100px' }) : null;
      var applyFamily = function (family) {
        var info = app.fontIndex.find(function (x) { return x.family === family; });
        app.setProps(ctx0.ids, textPatch(function (e) {
          var p = { fontFamily: family };
          if (info && info.weights.indexOf(e.fontWeight) < 0) { p.fontWeight = nearest(info.weights, e.fontWeight); }
          return p;
        }), { merge: false });
        D.$$('.dt-fontlist__item', list).forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-family') === family)); });
        drawWeights();
      };
      var draw = function () {
        var q = D.lower(search.value).trim();
        D.empty(list);
        var brandRoles = [['heading', say('Überschrift')], ['subheading', say('Zwischenüberschrift')], ['body', say('Fließtext')]];
        var brandFonts = app.brand && app.brand.fonts ? brandRoles.filter(function (r) { return app.brand.fonts[r[0]] && inLibrary(app.brand.fonts[r[0]]); }) : [];
        var brandNote = function (family) { return brandFonts.filter(function (r) { return app.brand.fonts[r[0]] === family; }).map(function (r) { return r[1]; }).join(', '); };
        var added = {};
        var add = function (family, note) {
          added[family] = true;
          var li = D.el('li', { role: 'presentation' });
          var b = D.el('button', { type: 'button', class: 'dt-fontlist__item', role: 'option', 'aria-selected': String(family === current()), 'data-family': family });
          // the line is set in its own font only when it comes into view: a list of 50 families does not load 50 font files at once
          var nameEl = D.el('span', { class: 'dt-fontlist__name', 'data-ff': D.fontClass(family), text: family });
          if (lazyFonts) { lazyFonts.observe(nameEl); } else { nameEl.classList.add(nameEl.getAttribute('data-ff')); }
          b.appendChild(nameEl);
          if (note) { b.appendChild(D.el('span', { class: 'dt-fontlist__note', text: note })); }
          b.appendChild(D.icon('check', 'dt-fontlist__check'));
          b.addEventListener('click', function () { applyFamily(family); });
          li.appendChild(b);
          list.appendChild(li);
        };
        // every family stands in the list once, in the first group it belongs to
        var group = function (title, families, note) {
          var rest = families.filter(function (family, i) { return !added[family] && families.indexOf(family) === i; });
          if (!rest.length) { return; }
          if (title) { list.appendChild(D.el('li', { class: 'dt-fontlist__head', role: 'presentation', text: title })); }
          rest.forEach(function (family) { add(family, note ? note(family) : ''); });
        };
        var all = app.fontIndex.map(function (f) { return f.family; });
        if (q) {
          group('', all.filter(function (family) { return D.lower(family).indexOf(q) >= 0; }));
          if (!list.firstChild) { list.appendChild(D.el('li', { class: 'dt-fontlist__head', text: say('Keine Schrift gefunden.') })); }
        } else {
          group(say('Im Design'), used, function (family) { return brandNote(family) ? say('Marke') : ''; });
          group(say('Marke'), brandFonts.map(function (r) { return app.brand.fonts[r[0]]; }), brandNote);
          group(list.firstChild ? say('Andere Schriften') : '', all);
          showCurrent();
        }
        drawWeights();
      };
      var drawWeights = function () {
        D.empty(weightsRow);
        var info = app.fontIndex.find(function (x) { return x.family === current(); });
        if (info && info.weights.length > 1) {
          var e0 = ctx0.first();
          info.weights.forEach(function (w) {
            var wb = D.el('button', { type: 'button', class: 'dt-chipbtn', text: D.WEIGHT_NAMES[w] || String(w), 'aria-pressed': String(e0 && e0.fontWeight === w) });
            wb.addEventListener('click', function () { app.setProps(ctx0.ids, textPatch(function () { return { fontWeight: w }; }), { merge: false }); drawWeights(); });
            weightsRow.appendChild(wb);
          });
        }
      };
      search.addEventListener('input', draw);
      search.addEventListener('keydown', function (ev) {
        ev.stopPropagation();
        var first = D.$('.dt-fontlist__item', list);
        // without a search word the arrow starts at the current font, and Enter changes nothing (it would take the first font of the list)
        var searching = search.value.trim() !== '';
        if (ev.key === 'ArrowDown') { ev.preventDefault(); var start = (!searching && D.$('.dt-fontlist__item[aria-selected="true"]', list)) || first; if (start) { start.focus(); } }
        if (ev.key === 'Enter' && searching && first) { first.click(); }
      });
      list.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') { return; }
        ev.preventDefault();
        var items = D.$$('.dt-fontlist__item', list);
        var i = items.indexOf(document.activeElement);
        var next = items[D.clamp(i + (ev.key === 'ArrowDown' ? 1 : -1), 0, items.length - 1)];
        if (next) { next.focus(); }
      });
      var upload = app.canEdit ? D.ui.textButton('upload', say('Schrift hochladen'), function () { api.close(false); D.io.pickFontFiles(ctx0.ids); }, { cls: 'dt-fontpop__upload' }) : null;
      el.appendChild(D.el('div', { class: 'dt-fontpop__top' }, search));
      el.appendChild(list);
      el.appendChild(weightsRow);
      var foot = D.el('div', { class: 'dt-fontpop__foot' });
      if (upload) { foot.appendChild(upload); }
      el.appendChild(foot);
      // "Weitere Schriften": only when the administrator switched the catalogue of fonts on
      if (app.canEdit && window.DtFontsMore) {
        window.DtFontsMore.available().then(function (yes) {
          if (!yes || !document.contains(foot)) { return; }
          foot.appendChild(D.ui.textButton('plus', say('Weitere Schriften …'), function () { api.close(false); D.io.moreFonts(ctx0.ids); }, { cls: 'dt-fontpop__more', title: say('Freie Schriften aus Google Fonts hinzufügen') }));
        });
      }
      draw();
      // the window has a search of its own
      D.ui.tell(search, { kind: 'none' });
      D.ui.tell(list, { kind: 'pick', title: say('Schriften'), placeholder: say('Schrift suchen'), value: current, fill: applyFamily, options: function () {
        var group = '';
        return D.$$('.dt-fontlist__head, .dt-fontlist__item', list).reduce(function (all, el) {
          var family = el.getAttribute('data-family');
          var note = D.$('.dt-fontlist__note', el);
          if (family) { all.push({ value: family, text: family, group: group, detail: note ? note.textContent : null, picture: 'font:' + family }); } else { group = el.textContent; }
          return all;
        }, []);
      } });
    }, { title: say('Schrift'), width: 300, keepEdit: false });
    if (opened) { showCurrent(); }
  }

  function textSpacingPopover(ctx0) {
    return ctx0.popoverButton({
      icon: 'text-wrap', text: say('Abstand'), label: say('Abstand'), title: say('Zeilenhöhe und Zeichenabstand'), width: 300,
      build: function (el) {
        var e0 = ctx0.first();
        var one = function (key, label, o) {
          var h = D.ui.number({ value: e0[key], min: o.min, max: o.max, step: o.step, digits: o.digits, suffix: o.suffix, label: label,
            onInput: function (v) { app.setProps(ctx0.ids, textPatch(function () { var p = {}; p[key] = D.round(v, o.digits); return p; }), { merge: 'tb:' + key + ':' + ctx0.ids.join(','), mergeMs: 1200 }); } });
          return D.ui.field(label, h.el);
        };
        el.appendChild(D.el('div', { class: 'dt-pop' }, [
          D.el('h4', { class: 'dt-pop__title', text: say('Abstand') }),
          D.el('div', { class: 'dt-grid2' }, [one('lineHeight', say('Zeilenhöhe'), { min: 0.5, max: 3, step: 0.05, digits: 2 }), one('letterSpacing', say('Zeichenabstand'), { min: -0.5, max: 2, step: 0.01, digits: 3, suffix: 'em' })]),
        ]));
      },
    });
  }

  /** How the words sit in their box: the vertical alignment, wrapping, and shrinking for the long names of a data list. */
  function textBoxPopover(ctx0) {
    return ctx0.popoverButton({
      icon: 'text-cursor-input', text: say('Textfeld'), label: say('Textfeld'), title: say('Senkrechte Ausrichtung, Umbruch, Passend machen'), width: 300,
      build: function (el) {
        var e0 = ctx0.first();
        var valign = D.ui.segmented({ label: say('Senkrechte Ausrichtung'), value: e0.valign, options: [{ value: 'top', icon: 'align-start-horizontal', title: say('Oben') }, { value: 'middle', icon: 'align-center-horizontal', title: say('Mitte') }, { value: 'bottom', icon: 'align-end-horizontal', title: say('Unten') }], onChange: function (v) { applyProps(ctx0.ids, { valign: v }, false); valign.set(v); } });
        var wrap = D.ui.switchBox({ label: say('Zeilenumbruch'), value: e0.wrap, onChange: function (v) { app.setProps(ctx0.ids, textPatch(function () { return { wrap: v }; }), { merge: false }); } });
        var fitSel = D.ui.select({ label: say('Passend machen'), value: e0.fit, items: [['none', say('Nicht verkleinern')], ['shrink', say('Verkleinern, bis es passt')]], onChange: function (v) { app.setProps(ctx0.ids, textPatch(function () { return { fit: v }; }), { merge: false }); minField.hidden = v !== 'shrink'; } });
        var minInput = D.ui.number({ value: e0.minFontSize, min: 0.5, max: 1000, step: 0.5, digits: 2, suffix: 'pt', label: say('Kleinste Größe'), onInput: function (v) { applyProps(ctx0.ids, { minFontSize: D.round(v, 2) }, 'minfont'); } });
        var minField = D.ui.field(say('Kleinste Größe'), minInput.el);
        minField.hidden = e0.fit !== 'shrink';
        el.appendChild(D.el('div', { class: 'dt-pop' }, [
          D.el('h4', { class: 'dt-pop__title', text: say('Textfeld') }),
          D.ui.field(say('Senkrecht im Textfeld'), valign.el), wrap.el,
          D.ui.field(say('Passend machen'), fitSel.el), minField,
          D.el('p', { class: 'dt-hint', text: say('Verkleinern hält lange Namen einer Datenliste im Feld.') }),
        ]));
      },
    });
  }

  builders.text = function (c) {
    var out = [];
    var famLabel = D.el('span', { class: 'dt-tb__fontname' });
    var famBtn = c.button({ label: say('Schrift'), title: say('Schrift wählen'), cls: 'dt-tb--font', chevron: true, onClick: function (b) { fontPopover(c, b); } });
    famBtn.insertBefore(famLabel, famBtn.firstChild);
    famBtn.setAttribute('aria-haspopup', 'dialog');
    var syncFam = function () { var e = c.first(); if (!e) { return; } famLabel.textContent = e.fontFamily; famLabel.className = 'dt-tb__fontname ' + D.fontClass(e.fontFamily); };
    D.ui.tell(famBtn, { kind: 'font', value: function () { return c.first().fontFamily; }, picture: function () { return 'font:' + c.first().fontFamily; } });
    syncFam();
    c.refresh(syncFam);
    out.push(famBtn);

    var seenSize = function () {
      var e = c.first();
      if (!e) { return; }
      var seen = D.text.sizeOf(e);
      size.set(seen);
      // "31+": the others are not as large, a number typed here makes them so
      if (document.activeElement !== size.input && c.ids.map(app.element).some(function (x) { return !!x && x.type === 'text' && Math.abs(D.text.sizeOf(x) - seen) > 0.05; })) { size.input.value += '+'; }
    };
    var size = D.ui.number({ value: D.text.sizeOf(c.first()), min: 1, max: 1000, step: 1, digits: 1, label: say('Schriftgröße'),
      onInput: function (v) { D.text.setSize(c.ids, v, 'tb:size:' + c.ids.join(',')); }, onCommit: seenSize });
    size.input.setAttribute('list', 'dt-sizes');
    size.input.disabled = c.disabled;
    var step = function (dir) {
      // every text one step from its own size: a headline stays larger than the line below it
      D.text.setSize(c.ids, function (e) {
        var seen = D.text.sizeOf(e);
        var next = dir > 0 ? SIZES.find(function (s) { return s > seen + 0.01; }) : SIZES.slice().reverse().find(function (s) { return s < seen - 0.01; });
        return next || Math.max(1, seen + dir);
      });
    };
    var minus = D.ui.iconButton('minus', say('Schrift verkleinern'), function () { step(-1); }, { cls: 'dt-tb dt-tb--sq', disabled: c.disabled });
    var plus = D.ui.iconButton('plus', say('Schrift vergrößern'), function () { step(1); }, { cls: 'dt-tb dt-tb--sq', disabled: c.disabled });
    var sizeGroup = D.el('div', { class: 'dt-tb__size', role: 'group', 'aria-label': say('Schriftgröße') }, [minus, size.el, plus]);
    c.refresh(seenSize);
    D.ui.tell(sizeGroup, Object.assign({}, size.el._ui, { kind: 'size', less: minus.title, more: plus.title, options: SIZES, value: function () { return parseFloat(size.input.value.replace(',', '.')) || 0; }, mixed: function () { return /\+$/.test(size.input.value); }, press: function (part) { step(part === 'less' ? -1 : 1); } }));
    out.push(sizeGroup);

    out.push(c.colourButton({ label: say('Textfarbe'), glyph: 'A', get: function () { return D.text.state(c.ids).color; }, apply: function (v, final) { D.text.setColour(c.ids, v, final); } }));
    out.push('sep');
    out.push(c.button({ icon: 'bold', label: say('Fett'), title: say('Fett ({0}+B)', D.modKey), pressed: function () { return D.text.state(c.ids).bold; }, onClick: function () { D.text.toggle(c.ids, 'bold'); } }));
    out.push(c.button({ icon: 'italic', label: say('Kursiv'), title: say('Kursiv ({0}+I)', D.modKey), pressed: function () { return D.text.state(c.ids).italic; }, onClick: function () { D.text.toggle(c.ids, 'italic'); } }));
    out.push(c.button({ icon: 'underline', label: say('Unterstrichen'), title: say('Unterstrichen ({0}+U)', D.modKey), pressed: function () { return D.text.state(c.ids).underline; }, onClick: function () { D.text.toggle(c.ids, 'underline'); } }));
    out.push(c.button({ icon: 'strikethrough', label: say('Durchgestrichen'), title: say('Durchgestrichen'), pressed: function () { return D.text.state(c.ids).strike; }, onClick: function () { D.text.toggle(c.ids, 'strike'); } }));
    out.push('sep');
    var alignIcons = { left: 'text-align-start', center: 'text-align-center', right: 'text-align-end' };
    var alignNames = { left: say('Linksbündig'), center: say('Zentriert'), right: say('Rechtsbündig') };
    var alignBtn = c.button({ icon: 'text-align-start', label: say('Ausrichtung'), title: say('Ausrichtung ändern'), onClick: function () {
      var order = ['left', 'center', 'right'];
      var next = order[(order.indexOf(c.first().align) + 1) % 3];
      applyProps(c.ids, { align: next }, false);
    } });
    c.refresh(function () {
      var e = c.first();
      if (!e) { return; }
      var use = alignBtn.querySelector('use');
      if (use) { use.setAttribute('href', '#dt-i-' + alignIcons[e.align]); }
      alignBtn.title = say('{0} (klicken zum Wechseln)', alignNames[e.align]);
    });
    out.push(alignBtn);
    if (phone.matches && c.els.length === 1) { out.push(c.button({ icon: 'pencil', label: say('Text bearbeiten'), onClick: function () { D.canvas.startTextEdit(c.ids[0]); } })); }
    out.push(c.button({ icon: 'case-upper', label: say('Großbuchstaben'), title: say('Großbuchstaben (aA)'), pressed: function () { var e = c.first(); return e && e.uppercase; }, onClick: function () { var on = !c.first().uppercase; app.setProps(c.ids, textPatch(function () { return { uppercase: on }; }), { merge: false }); } }));
    out.push(D.tbp.list(c));
    out.push(textSpacingPopover(c));
    out.push(textBoxPopover(c));
    out.push(D.tbp.effects(c));
    if (c.els.length === 1) { out.push(c.button({ icon: 'braces', label: say('Feld einfügen'), title: say('Einen Wert aus den Daten in den Text setzen (Zusatz)'), chevron: true, onClick: function (b) { D.menu.open(D.fieldBindingMenu(c.first()).submenu, { anchor: b }); } })); }
    return out.concat(tail(c));
  };

  // ================================================================================================ images

  function fitPopover(c) {
    return c.popoverButton({
      icon: 'expand', text: say('Einpassen'), label: say('Einpassen'), title: say('Wie das Bild in den Rahmen passt'), width: 280,
      build: function (el) {
        var e0 = c.first();
        var fit = D.ui.segmented({ label: say('Einpassen'), value: e0.fit, options: [{ value: 'contain', label: say('Ganz zeigen') }, { value: 'cover', label: say('Füllen') }, { value: 'fill', label: say('Strecken') }], onChange: function (v) { applyProps(c.ids, { fit: v }, false); fit.set(v); } });
        el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Einpassen') }), D.ui.field(say('Das Bild im Rahmen'), fit.el)]));
      },
    });
  }

  builders.image = function (c) {
    var out = [];
    var e0 = c.first();
    var multi = c.els.length > 1;
    if (!multi) {
      out.push(c.button({ icon: 'replace', text: e0.source ? say('Ersetzen') : say('Bild wählen'), label: e0.source ? say('Bild ersetzen') : say('Bild wählen'), title: e0.source ? say('Bild ersetzen') : say('Ein Bild aus den Uploads wählen'), cls: e0.source ? '' : 'dt-tb--accent', always: true, disabled: c.ro, onClick: function () { D.cmd.replaceImage(); } }));
      if (D.cmd.canCrop() && e0.source) { out.push(c.button({ icon: 'crop', text: say('Zuschneiden'), label: say('Zuschneiden'), title: say('Zuschneiden (Doppelklick)'), onClick: function () { D.cmd.crop(); } })); }
    }
    if (c.els.every(function (e) { return !!e.source; })) { out.push(D.tbp.adjust(c)); }
    out.push(D.tbp.mask(c));
    out.push(D.tbp.border(c));
    out.push(D.tbp.corners(c));
    out.push(fitPopover(c));
    out.push(D.tbp.flip(c));
    if (!multi && e0.source && e0.source.asset) {
      out.push(c.button({ icon: 'image-down', text: say('Als Hintergrund'), label: say('Als Hintergrund festlegen'), title: say('Das Bild wird der Hintergrund der Seite'), onClick: function () { D.cmd.setAsBackground(); } }));
    }
    return out.concat(tail(c));
  };

  // ================================================================================================ image strip

  function moveSlot(id, from, to) {
    var list = app.element(id).items.slice();
    if (to < 0 || to >= list.length) { return; }
    var it = list.splice(from, 1)[0];
    list.splice(to, 0, it);
    app.setProps([id], { items: list }, { merge: false });
  }

  function slotMenu(c, e, index) {
    var items = [{ label: say('Bild wählen …'), icon: 'replace', run: function () { D.cmd.replaceImage(index); } }];
    var imageFields = app.doc.fields.filter(function (f) { return f.type === 'image'; });
    var bind = imageFields.map(function (f) { return { label: f.label && f.label !== f.key ? f.key + ' – ' + f.label : f.key, icon: 'braces', checked: !!(e.items[index] && e.items[index].field && D.lower(e.items[index].field) === D.lower(f.key)), run: function () { D.cmd.bindField(e.id, f.key, index); } }; });
    if (bind.length) { bind.push({ type: 'separator' }); }
    bind.push({ label: say('Neues Bildfeld …'), icon: 'plus', run: function () { D.cmd.bindField(e.id, null, index); } });
    items.push({ label: say('An Feld binden (Zusatz)'), icon: 'braces', submenu: bind });
    items.push({ type: 'separator' });
    items.push({ label: say('Nach links'), icon: 'arrow-left', disabled: index < 1 ? say('Der Platz ist schon der erste.') : false, run: function () { moveSlot(e.id, index, index - 1); } });
    items.push({ label: say('Nach rechts'), icon: 'arrow-right', disabled: index >= e.items.length - 1 ? say('Der Platz ist schon der letzte.') : false, run: function () { moveSlot(e.id, index, index + 1); } });
    items.push({ type: 'separator' });
    items.push({ label: say('Platz leeren'), icon: 'x', disabled: e.items[index] ? false : say('Der Platz ist schon leer.'), run: function () { var list = app.element(e.id).items.slice(); list[index] = null; app.setProps([e.id], { items: list }, { merge: false }); } });
    items.push({ label: say('Platz entfernen'), icon: 'trash', danger: true, disabled: e.items.length < 2 ? say('Eine Bildleiste braucht mindestens einen Platz.') : false, run: function () { var list = app.element(e.id).items.slice(); list.splice(index, 1); app.setProps([e.id], { items: list }, { merge: false }); } });
    return items;
  }

  builders.strip = function (c) {
    var e0 = c.first();
    var out = [];
    var chips = D.el('div', { class: 'dt-slotchips', role: 'group', 'aria-label': say('Plätze der Bildleiste') });
    e0.items.forEach(function (item, index) {
      var thumb = D.el('button', { type: 'button', class: 'dt-slotchip' + (item ? '' : ' is-empty'), title: say('Platz {0}: {1} – Bild wählen', index + 1, item ? (item.asset ? item.asset : say('Feld „{0}“', D.fieldLabel(item.field))) : 'leer'), 'aria-label': say('Platz {0} wählen', index + 1), disabled: c.disabled, 'data-slot': index });
      if (item && item.asset) {
        var asset = app.assetByKey(item.asset);
        thumb.appendChild(D.el('img', { src: asset ? asset.url : '/media/' + encodeURIComponent(item.asset), alt: '', draggable: 'false' }));
      } else if (item && item.field) {
        thumb.appendChild(D.icon('braces'));
        thumb.classList.add('is-field');
      } else { thumb.appendChild(D.icon('plus')); }
      var more = D.el('button', { type: 'button', class: 'dt-slotchip__more', title: say('Platz {0}: mehr', index + 1), 'aria-label': say('Platz {0}: mehr', index + 1), disabled: c.ro }, D.icon('ellipsis'));
      var menu = function (anchor) { D.menu.open(slotMenu(c, app.element(e0.id), index), { anchor: anchor }); };
      more.addEventListener('click', function () { menu(more); });
      // under a finger there is no room for a second button on the picture (the style sheet takes it away there): a tap opens the same menu, "Bild wählen" stands first
      thumb.addEventListener('click', function () { if (more.offsetWidth) { D.cmd.replaceImage(index); } else { menu(thumb); } });
      chips.appendChild(D.el('span', { class: 'dt-slot' }, [thumb, more]));
    });
    D.ui.tell(chips, {
      kind: 'slots', off: function () { return c.ro; },
      slots: e0.items.map(function (item, index) {
        var at = chips.children[index];
        return { title: at.children[0].title, more: at.children[1].title, icon: item && item.asset ? null : item ? 'braces' : 'plus', picture: item && item.asset ? 'asset:' + item.asset : null, off: c.disabled };
      }),
      press: function (part) { var at = /^(\d+)(:menu)?$/.exec(part); if (!at || (c.disabled && !at[2])) { return; } if (at[2]) { D.menu.open(slotMenu(c, app.element(e0.id), Number(at[1])), { anchor: chips }); } else { D.cmd.replaceImage(Number(at[1])); } },
    });
    out.push(chips);
    out.push(c.button({ icon: 'plus', label: say('Platz hinzufügen'), disabled: e0.items.length >= 12, onClick: function () { var list = app.element(e0.id).items.slice(); list.push(null); app.setProps([e0.id], { items: list }, { merge: false }); } }));
    out.push(c.popoverButton({
      icon: 'move-horizontal', text: say('Abstand'), label: say('Abstand und Ausrichtung'), width: 280,
      build: function (el) {
        var gap = D.ui.number({ value: c.first().gap, min: 0, step: app.unit() === 'px' ? 1 : 0.5, digits: 2, suffix: D.unitLabel(app.unit()), label: say('Abstand'), onInput: function (v) { applyProps(c.ids, { gap: D.round(v, 2) }, 'gap'); } });
        var align = D.ui.segmented({ label: say('Ausrichtung'), value: c.first().align, options: [{ value: 'left', icon: 'text-align-start', title: say('Links') }, { value: 'center', icon: 'text-align-center', title: say('Mitte') }, { value: 'right', icon: 'text-align-end', title: say('Rechts') }], onChange: function (v) { applyProps(c.ids, { align: v }, false); align.set(v); } });
        el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Abstand und Ausrichtung') }), D.ui.field(say('Abstand'), gap.el), D.ui.field(say('Ausrichtung'), align.el), D.el('p', { class: 'dt-hint', text: say('Leere Plätze rücken auf: die übrigen Bilder wandern nach links (oder zur Mitte, zum rechten Rand).') })]));
      },
    }));
    out.push(D.tbp.mask(c));
    out.push(D.tbp.border(c));
    return out.concat(tail(c));
  };

  // ================================================================================================ shapes, lines, icons

  /** The width and the kind of a stroke: the popover of a line, and the lower half of "Rand" of a shape. */
  function strokeFields(c) {
    var e0 = c.first();
    var width = D.ui.number({ value: e0.strokeWidth, min: 0, max: 1000, step: 0.25, digits: 2, suffix: 'pt', label: say('Stärke'), onInput: function (v) { applyProps(c.ids, { strokeWidth: D.round(v, 2) }, 'sw'); } });
    var dash = D.ui.segmented({ label: say('Linienart'), value: e0.dash, options: [{ value: 'solid', label: say('Durchgezogen') }, { value: 'dashed', label: say('Gestrichelt') }, { value: 'dotted', label: say('Gepunktet') }], onChange: function (v) { applyProps(c.ids, { dash: v }, false); dash.set(v); } });
    return [D.ui.field(say('Stärke'), width.el), D.ui.field(say('Art'), dash.el)];
  }

  builders.shape = function (c) {
    var out = [];
    out.push(c.colourButton({ icon: 'paint-bucket', text: say('Füllung'), label: say('Füllung'), allowNone: true, allowGradient: true, noneLabel: say('Keine Füllung'), get: function () { var e = c.first(); return e ? e.fill : null; }, apply: function (v, final) { applyProps(c.ids, { fill: v }, final ? false : 'fill', 1500); } }));
    out.push(c.borderButton({ text: say('Rand'), label: say('Rand'), colourLabel: say('Randfarbe'), allowNone: true, noneLabel: say('Kein Rand'), get: function () { var e = c.first(); return e ? e.stroke : null; }, apply: function (v, final) { if (v === null || typeof v === 'string') { applyProps(c.ids, v === null ? { stroke: null } : { stroke: v, strokeWidth: Math.max(c.first().strokeWidth, 0.5) }, final ? false : 'stroke', 1500); } }, kids: function () { return strokeFields(c); } }));
    out.push(D.tbp.shapeKind(c));
    if (c.els.every(function (e) { return e.shape === 'rect'; })) {
      out.push(c.popoverButton({
        icon: 'square-round-corner', text: say('Ecken'), label: say('Ecken'), title: say('Eckenradius'), width: 260,
        build: function (el) {
          var max = D.round(Math.min(c.first().w, c.first().h) / 2, 2);
          var slider = D.ui.slider({ min: 0, max: Math.max(max, 1), step: 0.5, digits: 1, value: c.first().radius, suffix: D.unitLabel(app.unit()), label: say('Eckenradius'), onInput: function (v) { applyProps(c.ids, { radius: D.round(v, 2) }, 'radius'); } });
          el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Ecken') }), slider.el]));
        },
      }));
    }
    out.push(D.tbp.flip(c));
    return out.concat(tail(c));
  };

  builders.line = function (c) {
    var out = [];
    out.push(c.colourButton({ icon: 'paintbrush', text: say('Farbe'), label: say('Linienfarbe'), get: function () { var e = c.first(); return e ? e.stroke : '#000000'; }, apply: function (v, final) { if (typeof v === 'string') { applyProps(c.ids, { stroke: v }, final ? false : 'stroke', 1500); } } }));
    out.push(c.popoverButton({ icon: 'minus', text: say('Linie'), label: say('Linienstärke und -art'), width: 280, build: function (el) { el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Linie') })].concat(strokeFields(c)))); } }));
    out.push(D.tbp.lineEnds(c));
    return out.concat(tail(c));
  };

  builders.icon = function (c) {
    var out = [];
    if (c.els.length === 1) { out.push(D.tbp.iconReplace(c)); }
    out.push(c.colourButton({ icon: 'paintbrush', text: say('Farbe'), label: say('Iconfarbe'), get: function () { var e = c.first(); return e ? e.color : '#000000'; }, apply: function (v, final) { if (typeof v === 'string') { applyProps(c.ids, { color: v }, final ? false : 'colour', 1500); } } }));
    out.push(c.popoverButton({
      icon: 'minus', text: say('Strichstärke'), label: say('Strichstärke'), width: 260,
      build: function (el) {
        var slider = D.ui.slider({ min: 0.5, max: 4, step: 0.25, digits: 2, value: c.first().strokeWidth, label: say('Strichstärke'), onInput: function (v) { applyProps(c.ids, { strokeWidth: D.round(v, 2) }, 'sw'); } });
        el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Strichstärke') }), slider.el]));
      },
    }));
    out.push(D.tbp.flip(c));
    return out.concat(tail(c));
  };

  // ================================================================================================ codes

  function codeStatus(e) {
    var resolved = window.DtEngine.resolveText(e.value, app.doc.fields, app.values || {}, app.doc.locale, 'empty');
    if (e.type === 'qr') {
      if (!resolved.trim()) { return say('Der QR-Code braucht einen Inhalt.'); }
      var q = window.DtEngine.qrEncode(resolved, e.ecc);
      return q.ok ? '' : q.reason;
    }
    var b = window.DtEngine.barcodeInfo(e.format, resolved);
    return b.ok ? '' : b.reason;
  }

  function codeControls(c) {
    var e0 = c.first();
    var out = [];
    var input = D.el('input', { type: 'text', class: 'mat-input mat-input--sm dt-tb__input', 'aria-label': e0.type === 'qr' ? say('Inhalt des QR-Codes') : say('Wert des Barcodes'), placeholder: e0.type === 'qr' ? say('Link oder Text') : say('Zahl oder Text'), maxlength: e0.type === 'qr' ? 1000 : 80, disabled: c.disabled, autocomplete: 'off', spellcheck: 'false' });
    input.value = e0.value;
    input.addEventListener('input', function () { applyProps(c.ids, { value: input.value }, 'codevalue'); });
    input.addEventListener('keydown', function (ev) { ev.stopPropagation(); if (ev.key === 'Enter') { input.blur(); } });
    c.refresh(function () { var e = c.first(); if (e && document.activeElement !== input && input.value !== e.value) { input.value = e.value; } });
    D.ui.tell(input, { kind: 'input', placeholder: input.placeholder, most: input.maxLength, value: function () { return input.value; }, fill: function (v) { input.value = v; input.dispatchEvent(new Event('input')); } });
    out.push(input);
    var status = D.el('span', { class: 'dt-tb__status', role: 'status', 'data-tool': say('Meldung') });
    var sync = function () { var e = c.first(); var msg = e ? codeStatus(e) : ''; if (msg !== status.textContent) { status.textContent = msg; status.hidden = !msg; refit = true; } input.classList.toggle('is-invalid', !!msg); input.title = msg || ''; };
    D.ui.tell(status, { kind: 'status' });
    status.hidden = true;
    sync();
    c.refresh(sync);
    out.push(status);
    var fieldItems = D.fieldBindingMenu(e0);
    if (fieldItems) { out.push(c.button({ icon: 'braces', label: say('Feld einfügen'), title: say('Platzhalter eines Feldes einfügen (Zusatz)'), chevron: true, onClick: function (b) { D.menu.open(fieldItems.submenu, { anchor: b }); } })); }
    if (e0.type === 'barcode') {
      var formats = [['ean13', 'EAN-13'], ['ean8', 'EAN-8'], ['code128', 'Code 128']];
      var fb = c.button({ icon: 'barcode', text: 'EAN-13', label: say('Format'), chevron: true, onClick: function (b) {
        D.menu.open(formats.map(function (f) { return { label: f[1], checked: c.first().format === f[0], run: function () { applyProps(c.ids, { format: f[0] }, false); } }; }), { anchor: b });
      } });
      c.refresh(function () { var e = c.first(); if (e) { fb.querySelector('.dt-tb__text').textContent = formats.find(function (f) { return f[0] === e.format; })[1]; refit = true; } });
      fb.querySelector('.dt-tb__text').textContent = formats.find(function (f) { return f[0] === e0.format; })[1];
      out.push(fb);
      out.push(c.button({ icon: 'type', label: say('Zahlen unter dem Code'), title: say('Zahlen unter dem Code zeigen'), pressed: function () { var e = c.first(); return e && e.showText; }, onClick: function () { applyProps(c.ids, { showText: !c.first().showText }, false); } }));
    } else {
      var eccs = [['L', say('Niedrig (L)')], ['M', say('Mittel (M)')], ['Q', say('Hoch (Q)')], ['H', say('Sehr hoch (H)')]];
      out.push(c.button({ icon: 'shapes', text: say('Fehlerkorrektur'), label: say('Fehlerkorrektur'), chevron: true, onClick: function (b) {
        D.menu.open(eccs.map(function (f) { return { label: f[1], checked: c.first().ecc === f[0], run: function () { applyProps(c.ids, { ecc: f[0] }, false); } }; }), { anchor: b });
      } }));
      out.push(c.button({ icon: 'square-dashed', text: say('Rand'), label: say('Freier Rand um den Code'), title: say('Ruhezone: ein freier Rand um den Code (macht ihn besser lesbar)'), pressed: function () { var e = c.first(); return e && e.quiet; }, onClick: function () { applyProps(c.ids, { quiet: !c.first().quiet }, false); } }));
    }
    out.push(c.colourButton({ icon: 'paintbrush', text: say('Farbe'), label: say('Farbe'), get: function () { var e = c.first(); return e ? e.color : '#000000'; }, apply: function (v, final) { if (typeof v === 'string') { applyProps(c.ids, { color: v }, final ? false : 'colour', 1500); } } }));
    out.push(c.colourButton({ icon: 'paint-bucket', text: say('Hintergrund'), label: say('Hintergrund des Codes'), allowNone: true, noneLabel: say('Transparent'), get: function () { var e = c.first(); return e ? e.background : '#ffffff'; }, apply: function (v, final) { if (v === null || typeof v === 'string') { applyProps(c.ids, { background: v }, final ? false : 'codebg', 1500); } } }));
    return out;
  }

  builders.qr = function (c) { return codeControls(c).concat(tail(c)); };
  builders.barcode = function (c) { return codeControls(c).concat(tail(c)); };

  // ================================================================================================ several, groups

  builders.group = function (c) { return builders.multi(c); };

  /** Ausrichten and Verteilen: for several nodes of any kind and for a group (Gruppieren stands in the bar at the element). */
  function multiControls(c) {
    var out = [];
    out.push(c.button({ icon: 'align-center-vertical', text: say('Ausrichten'), label: say('Ausrichten'), chevron: true, onClick: function (b) {
      var alignAt = function (mode) { return function () { app.align(mode, c.els.length === 1); }; };
      var items = [
        { label: c.els.length > 1 ? say('Links (aneinander)') : say('Links'), icon: 'align-start-vertical', run: alignAt('left') },
        { label: say('Zentriert'), icon: 'align-center-vertical', run: alignAt('centre') },
        { label: say('Rechts'), icon: 'align-end-vertical', run: alignAt('right') },
        { label: say('Oben'), icon: 'align-start-horizontal', run: alignAt('top') },
        { label: say('Mitte'), icon: 'align-center-horizontal', run: alignAt('middle') },
        { label: say('Unten'), icon: 'align-end-horizontal', run: alignAt('bottom') },
      ];
      if (c.els.length > 1) {
        items.push({ type: 'separator' });
        items.push({ label: say('Horizontal verteilen'), icon: 'align-horizontal-space-between', disabled: c.els.length < 3 ? say('Verteilen geht ab drei Elementen.') : false, run: function () { app.distribute('x'); } });
        items.push({ label: say('Vertikal verteilen'), icon: 'align-vertical-space-between', disabled: c.els.length < 3 ? say('Verteilen geht ab drei Elementen.') : false, run: function () { app.distribute('y'); } });
      }
      D.menu.open(items, { anchor: b });
    } }));
    if (c.els.length > 1) {
      out.push(c.button({ icon: 'align-horizontal-space-between', text: say('Verteilen'), label: say('Verteilen'), chevron: true, disabled: c.els.length < 3, title: c.els.length < 3 ? say('Verteilen geht ab drei Elementen.') : say('Gleiche Abstände'), onClick: function (b) {
        D.menu.open([
          { label: say('Horizontal verteilen'), icon: 'align-horizontal-space-between', run: function () { app.distribute('x'); } },
          { label: say('Vertikal verteilen'), icon: 'align-vertical-space-between', run: function () { app.distribute('y'); } },
        ], { anchor: b });
      } }));
    }
    return out;
  }

  builders.multi = function (c) { return multiControls(c).concat(tail(c)); };

  // ================================================================================================ the page

  var pageBgButton = null;

  builders.page = function (c) {
    var out = [];
    if (c.ro) { out.push(D.ui.tell(D.el('span', { class: 'dt-tb__note', 'data-tool': 'note', text: D.roText() }), { kind: 'note' })); return out; }
    pageBgButton = c.colourButton({ icon: 'palette', text: say('Hintergrund'), label: say('Hintergrundfarbe'), allowGradient: true, get: function () { var bg = app.page().background; return bg.gradient || bg.color; }, apply: function (v, final) {
      if (typeof v === 'string') { app.setBackground({ color: v, gradient: null }, { merge: final ? false : 'bgcolor' }); }
      else if (v && typeof v === 'object') { app.setBackground({ gradient: v }, { merge: final ? false : 'bggradient' }); }
    } });
    out.push(pageBgButton);
    out.push(c.button({ icon: 'image', text: say('Bild'), label: say('Hintergrundbild'), title: say('Hintergrundbild wählen'), onClick: function () { D.cmd.pickBackgroundImage(); } }));
    var remove = c.button({ icon: 'x', text: say('Bild entfernen'), label: say('Hintergrundbild entfernen'), onClick: function () { D.cmd.removeBackgroundImage(); } });
    var fitSel = c.popoverButton({ icon: 'expand', text: say('Einpassen'), label: say('Einpassen'), title: say('Hintergrundbild einpassen'), width: 260, build: function (el) {
      var fit = D.ui.segmented({ label: say('Bild einpassen'), value: app.page().background.fit, options: [{ value: 'cover', label: say('Füllen') }, { value: 'contain', label: say('Ganz zeigen') }, { value: 'fill', label: say('Strecken') }], onChange: function (v) { app.setBackground({ fit: v }, { merge: false }); fit.set(v); } });
      el.appendChild(D.el('div', { class: 'dt-pop' }, [D.el('h4', { class: 'dt-pop__title', text: say('Hintergrundbild einpassen') }), fit.el]));
    } });
    var syncBg = function () { var has = !!app.page().background.asset; remove.hidden = !has; fitSel.hidden = !has; };
    syncBg();
    c.refresh(syncBg);
    out.push(remove);
    out.push(fitSel);
    if (phone.matches) { out.push(c.button({ icon: 'file-plus', text: say('Seite hinzufügen'), label: say('Seite hinzufügen'), onClick: function () { D.cmd.addPage(); } })); }   // elsewhere the page strip has room for it
    out.push(c.button({ icon: 'scaling', text: say('Größe ändern'), label: say('Größe ändern'), title: say('Format der Seite ändern'), always: true, onClick: function () { D.file.resizeDialog(); } }));
    return out;
  };

  // ================================================================================================ build / refresh

  function sigOf(els) {
    return JSON.stringify([app.editable(), app.pageIndex, els.map(function (e) {
      return [e.id, e.type, e.shape || '', e.locked, e.type === 'image' ? !!e.source : '', e.type === 'imageStrip' ? e.items.map(function (i) { return i ? (i.asset || '{' + i.field) : ''; }).join(',') : '', e.format || '', e.type === 'group' ? e.children.length : ''];
    }), app.doc.fields.length, !!app.page().background.asset, app.canGroup(), app.canUngroup(), D.cmd.canCrop()]);
  }

  function build(keepPopover) {
    var els = app.selected();
    signature = sigOf(els);
    if (keepPopover !== true) { D.popover.close(); }
    closeMore(false);
    var focused = row && host.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON' ? keyOf(document.activeElement) : null;
    ctx = makeContext(els);
    var controls;
    if (override) { controls = override(ctx); }
    else {
      controls = (builders[ctx.kind] || builders.multi)(ctx);
      (extensions[ctx.kind] || []).forEach(function (fn) { controls = fn(ctx, controls) || controls; });
      // several nodes of one kind (two texts, three shapes) keep the controls of the kind and get Ausrichten and Verteilen
      if (ctx.els.length > 1 && ctx.kind !== 'multi' && ctx.kind !== 'group') { controls = controls.concat(multiControls(ctx)); }
    }
    place(controls);
    host.setAttribute('data-kind', ctx.kind);
    host.classList.toggle('is-mode', !!override);
    ctx.refreshers.forEach(function (fn) { fn(); });
    fit();
    row.scrollLeft = 0;
    if (focused) { focusOn(focused); }
  }

  function separator() { return D.el('span', { class: 'dt-ctx__sep', role: 'separator' }); }

  /** Sorts the controls into the bar and "Mehr" (PLACES). The controls of a mode (cropping) stand all in the bar, in the order they came. */
  function place(controls) {
    var plan = override || (ctx.ro && ctx.kind === 'page') ? null : PLACES[ctx.kind];
    var byKey = {};
    var rest = [];
    controls.forEach(function (el) { if (el && el !== 'sep') { byKey[keyOf(el)] = el; rest.push(el); } });
    var take = function (key) { var el = byKey[key]; if (el) { delete byKey[key]; rest.splice(rest.indexOf(el), 1); } return el || null; };
    D.empty(row);
    D.empty(more);
    parts = { bar: [], leave: [], fixed: [] };
    if (plan) {
      ((phone.matches && plan.phone) || plan.bar).forEach(function (key) { var el = key === '|' ? separator() : take(key); if (el) { parts.bar.push(el); } });
      parts.fixed = rest;
      parts.leave = plan.leave.map(function (key) { return parts.bar.find(function (el) { return keyOf(el) === key; }); }).filter(Boolean);
    } else {
      parts.bar = controls.filter(Boolean).map(function (el) { return el === 'sep' ? separator() : el; });
      if (!override) { parts.leave = parts.bar.filter(function (el) { return el.tagName === 'BUTTON'; }).reverse(); }   // a kind of its own (D.toolbar.register) without a place in the table
    }
    // what is no button (the size of the letters) has its word too, for the row of a phone
    parts.bar.forEach(function (el) { if (WORDS[keyOf(el)] && !D.$('.dt-tb__text', el)) { el.appendChild(D.el('span', { class: 'dt-tb__text', 'aria-hidden': 'true', text: WORDS[keyOf(el)] })); } row.appendChild(el); });
    parts.fixed.forEach(function (el) { more.appendChild(el); });
  }

  /**
   * What does not fit moves into "Mehr", one control after the other, and comes back as soon as there is room. Only what has to move is touched: a field somebody types in keeps its focus.
   * On a phone the row is swiped, nothing has to leave it.
   */
  function fit() {
    refit = false;
    if (!parts) { return; }
    var active = document.activeElement;
    var next = null;
    parts.bar.slice().reverse().forEach(function (el) { if (el.parentNode !== row) { row.insertBefore(el, next); } next = el; });
    var foldAway = D.$('.dt-more__line', more);
    if (foldAway) { more.removeChild(foldAway); }
    moreButton.hidden = !!override || !parts.fixed.length;
    host.classList.remove('is-compact');
    tidyLines();
    if (override) { if (inner.scrollWidth > inner.clientWidth + 1) { host.classList.add('is-compact'); } edges(); return; }
    var gone = [];
    while (!phone.matches && inner.scrollWidth > inner.clientWidth + 1 && gone.length < parts.leave.length) {
      var el = parts.leave[gone.length];
      gone.push(el);
      row.removeChild(el);
      moreButton.hidden = false;
      tidyLines();
    }
    parts.bar.filter(function (el) { return gone.indexOf(el) >= 0; }).reverse().forEach(function (el) { more.insertBefore(el, more.firstChild); });
    if (gone.length && parts.fixed.length) { more.insertBefore(D.el('div', { class: 'dt-more__line', role: 'separator' }), parts.fixed[0]); }
    if (active && active !== document.activeElement && row.contains(active)) { active.focus({ preventScroll: true }); }
    edges();
    roving.sync();
  }

  /** A thin line stands between two groups, never at an end and never beside another one. */
  function tidyLines() {
    var open = null;      // a line that waits for a control behind it
    var any = false;
    Array.prototype.forEach.call(row.children, function (el) {
      if (el.classList.contains('dt-ctx__sep')) { el.hidden = true; if (any && !open) { open = el; } return; }
      if (el.hidden) { return; }
      if (open) { open.hidden = false; open = null; }
      any = true;
    });
  }

  /** The swiped row of a phone fades out at the end that has more. */
  function edges() {
    host.classList.toggle('has-before', row.scrollLeft > 4);
    host.classList.toggle('has-after', row.scrollLeft < row.scrollWidth - row.clientWidth - 4);
  }

  function refresh() {
    if (!ctx) { return; }
    ctx.refreshers.forEach(function (fn) { fn(); });
    if (refit) { fit(); }
  }

  // ================================================================================================ "Mehr"

  function moreOpen() { return !!more && !more.hidden; }

  /**
   * The rest of the controls, with their words. The panel is a part of the toolbar, so its controls are alive like those on the bar. When there is no room for the small bar at the element (it fills
   * the view), its commands stand here too: they must never be out of reach.
   */
  function openMore(byKeyboard) {
    D.popover.close();
    D.menu.close();
    D.$$('[data-homeless]', more).forEach(function (el) { el.remove(); });
    if (D.quickbar && D.quickbar.homeless()) {
      var add = function (el) { el.setAttribute('data-homeless', ''); more.appendChild(el); };
      add(D.el('div', { class: 'dt-more__line', role: 'separator' }));
      D.quickbar.commands().forEach(function (o) { add(ctx.button({ icon: o.icon, label: o.label, title: o.title, always: o.always, chevron: o.menu, onClick: o.run })); });
    }
    more.hidden = false;
    host.classList.add('is-more');
    moreButton.setAttribute('aria-expanded', 'true');
    var room = host.getBoundingClientRect();
    var at = moreButton.getBoundingClientRect();
    more.style.setProperty('--dt-more-x', Math.round(D.clamp(at.left - room.left, 8, Math.max(8, room.width - more.offsetWidth - 8))) + 'px');
    more.style.setProperty('--dt-more-top', Math.round(room.bottom) + 'px');
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onMoreKey, true);
    if (byKeyboard) { var first = moreItems()[0]; if (first) { first.focus({ preventScroll: true }); } }
  }

  function closeMore(focusBack) {
    if (!moreOpen()) { return; }
    var had = more.contains(document.activeElement);
    more.hidden = true;
    host.classList.remove('is-more');
    moreButton.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onMoreKey, true);
    if (had || focusBack) { moreButton.focus({ preventScroll: true }); }
  }

  /** A button of "Mehr" was pressed. A switch (underlined) leaves the panel open: often a second one follows. Everything else closes it, and what opens now belongs to the button "Mehr". */
  function leaveMore(button, stay) {
    if (D.native) { return button; }     // "Mehr" of the window closes by itself
    if (!more || !more.contains(button)) { return button; }
    if (stay) { return button; }
    closeMore(false);
    return moreButton;
  }

  function moreItems() { return D.$$('button:not(:disabled)', more).filter(function (b) { return b.offsetParent !== null; }); }

  function onOutside(ev) {
    if (more.contains(ev.target) || moreButton.contains(ev.target)) { return; }
    closeMore(false);
  }

  function onMoreKey(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMore(more.contains(document.activeElement)); return; }
    var inside = more.contains(document.activeElement);
    if (!inside && document.activeElement !== moreButton) { return; }
    var items = moreItems();
    var i = items.indexOf(document.activeElement);
    var to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i < 0 ? -1 : i - 1, ArrowLeft: i < 0 ? -1 : i - 1, Home: 0, End: -1 }[ev.key];
    if (ev.key === 'Tab') { closeMore(true); return; }
    if (to === undefined || !items.length) { return; }
    ev.preventDefault();
    ev.stopPropagation();
    items[(to + items.length) % items.length].focus({ preventScroll: false });
  }

  // ================================================================================================ the keyboard

  var roving = { sync: function () {} };

  /** After the toolbar was built anew the focus goes back to the button it was on (a slot was added, a picture changed). */
  function focusOn(key) {
    var el = parts.bar.concat(parts.fixed).find(function (x) { return keyOf(x) === key && !x.disabled; });
    if (el && !row.contains(el)) { el = moreButton; }
    if (el) { el.focus({ preventScroll: true }); }
  }

  function update(ev) {
    if (!app.doc) { return; }
    if (override) { return; }
    var els = app.selected();
    // the same nodes of the same kind with another look (a shape became a star): the toolbar is drawn again, a popover that is open stays
    if (sigOf(els) !== signature) { build(!!ctx && els.length === ctx.ids.length && els.every(function (e, i) { return e.id === ctx.ids[i]; }) && kindOf(els) === ctx.kind); return; }
    refresh();
  }

  function init(theApp, container) {
    app = theApp;
    host = container;
    row = D.el('div', { class: 'dt-ctx__row' });
    moreButton = D.el('button', { type: 'button', class: 'dt-tb dt-tb--text dt-ctx__more', 'aria-label': say('Mehr'), title: say('Mehr Werkzeuge'), 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'dt-more' }, [D.icon('ellipsis'), D.el('span', { class: 'dt-tb__text', text: say('Mehr') })]);
    inner = D.el('div', { class: 'dt-ctx__inner', role: 'toolbar', 'aria-label': say('Werkzeuge für die Auswahl') }, [row, moreButton]);
    more = D.el('div', { class: 'dt-more', id: 'dt-more', role: 'group', 'aria-label': say('Mehr Werkzeuge'), hidden: true });
    host.appendChild(inner);
    host.appendChild(more);
    moreButton.addEventListener('click', function (ev) { if (moreOpen()) { closeMore(false); } else { openMore(ev.detail === 0); } });
    row.addEventListener('scroll', edges, { passive: true });
    roving = D.ui.roving(inner, function () { return override ? [] : D.$$('button:not(:disabled), input:not(:disabled)', inner).filter(function (x) { return x.offsetParent !== null; }); });
    // Escape in the toolbar gives the keys back to the canvas; the next one takes the selection away
    inner.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || override || D.popover.isOpen() || D.canvas.isEditing() || ev.target.tagName !== 'BUTTON') { return; }
      ev.preventDefault();
      ev.stopPropagation();
      document.getElementById('dt-viewport').focus({ preventScroll: true });
    });
    phone.addEventListener('change', function () { if (app.doc) { build(); } });
    // the toolbar does not take the focus from a text that is being edited
    host.setAttribute('data-keep-edit', '');
    host.addEventListener('mousedown', function (ev) { if (!/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && !ev.target.closest('input, select, textarea')) { ev.preventDefault(); } });
    var sizes = D.el('datalist', { id: 'dt-sizes' });
    SIZES.forEach(function (s) { sizes.appendChild(D.el('option', { value: String(s) })); });
    document.body.appendChild(sizes);
    if (window.ResizeObserver) { var last = 0; new ResizeObserver(function () { var w = host.clientWidth; if (w !== last) { last = w; closeMore(false); fit(); } }).observe(host); }
    app.on('selection', function () { if (!override) { build(); } });
    app.on('page', function () { if (!override) { build(); } });
    app.on('readonly', build);
    app.on('doc', update);
    app.on('fonts', build);
    app.on('assets', function () { if (ctx && ctx.kind === 'strip') { build(); } });
    app.on('preview', refresh);
    app.on('textrange', refresh);      // other words are marked in the open text field
    app.on('rendered', function () { if (ctx && (ctx.kind === 'qr' || ctx.kind === 'barcode' || ctx.kind === 'text')) { refresh(); } });   // a text is measured right when its font has arrived
    // bold / italic / underline typed while a text is edited
    app.on('format', function (which) {
      var e = app.single();
      if (!e || e.type !== 'text') { return; }
      D.text.toggle([e.id], { b: 'bold', i: 'italic', u: 'underline' }[which]);
    });
    if (app.doc) { build(); }
  }

  D.toolbar = {
    init: init,
    rebuild: build,
    refresh: refresh,
    /** Registers the builder of a kind: build(ctx) returns an array of controls ('sep' = separator). */
    register: function (kind, fn) { builders[kind] = fn; },
    /** Adds or changes controls of a kind: fn(ctx, controls) returns the new list (or nothing when it changed the array). */
    extend: function (kind, fn) { (extensions[kind] = extensions[kind] || []).push(fn); },
    /** Replaces the toolbar by fn(ctx) -> controls (crop mode) until it is called with null. */
    setOverride: function (fn) { override = fn || null; if (app && app.doc) { build(); } },
    openBackgroundColour: function () { if (pageBgButton && document.contains(pageBgButton)) { pageBgButton.click(); } else { app.select([]); setTimeout(function () { if (pageBgButton) { pageBgButton.click(); } }, 30); } },
    kindOf: kindOf,
    keyOf: keyOf,
    /** What stands where, for a window that draws the toolbar itself (designer.options.js). */
    parts: function () { return parts && { kind: ctx.kind, mode: !!override, bar: parts.bar, leave: parts.leave, fixed: parts.fixed }; },
    control: function (key) { return (parts ? parts.bar.concat(parts.fixed) : []).find(function (el) { return keyOf(el) === key; }) || null; },
    helpers: { applyProps: applyProps, textPatch: textPatch, opacityPopover: opacityPopover },
  };
})();
