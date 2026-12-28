/* MatCan editor: the toolbar in the window of a program (docs/HOST.md, "The row of options"). The program draws the row, its flyouts and its menus; what they are made of is still built here, once, by
   designer.toolbar.js and the popovers, only hidden. This file reads it from the elements: a control says itself what it is (D.ui.tell, el._ui), plain buttons, headings and hints need not.
   Whatever somebody does in the window comes back as an order, and the control does what it does in a browser. In a browser there is no DtHost and nothing happens here.
   D.native = { draws(anchor), placeOf(anchor), popover(el, anchor, options), menu(items, anchor), closeMenu(), page(def), tell(), describe(), and for the column (designer.side.js):
   form(el, title), fill(el, title, key, value, moving), take(el, title, key), words(el), iconOf(el), pictures, queued(make), SCALE, canvasOf(width, height), blobOf(canvas) }. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var host = window.DtHost;
  if (!D || !D.app || !host || (host.native || []).indexOf('options') < 0) { return; }

  var app = D.app;
  var bar = document.getElementById('dt-ctx');
  var done = 0;            // the last order that was carried out
  var made = 0;            // popovers and menus are counted, so that an order for one that has gone does nothing
  var open = null;         // the popover the window shows: { id, key, el, title, width }
  var menu = null;         // the menu the window shows: { id, key, items }
  var place = null;        // where the button stands that was pressed last: { key, x, width } from the left edge of the page
  var QUICK = 'quick:';

  // ================================================================================================ reading the elements

  function words(el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; }

  function iconOf(el) {
    var use = el.querySelector('.mat-icon:not(.dt-tb__chev) use');
    return use ? use.getAttribute('href').replace('#dt-i-', '') : null;
  }

  function call(what) { return typeof what === 'function' ? what() : what; }

  /** On the row. What a control has said of itself counts more than what can be seen of it. */
  function control(el, key) {
    var ui = el._ui || {};
    var word = el.querySelector('.dt-tb__text');
    var on = el.getAttribute('aria-pressed');
    var out = {
      key: key || D.toolbar.keyOf(el), kind: ui.kind || 'button', label: D.toolbar.keyOf(el), title: el.title || el.getAttribute('aria-label') || '', icon: iconOf(el),
      // word: beside the icon where there is room for words, in "Mehr"; text: on the row too
      word: words(word), text: el.classList.contains('dt-tb--text') ? words(word) : null,
      opens: !!el.querySelector('.dt-tb__chev:not(.is-quiet)') || el.hasAttribute('aria-haspopup') || el.hasAttribute('data-page'), chevron: !!el.querySelector('.dt-tb__chev:not(.is-quiet)'),
      on: on === null ? null : on, off: ui.off ? !!ui.off() : !!el.disabled, hidden: el.hidden, main: el.classList.contains('dt-tb--accent') || el.classList.contains('is-active'),
    };
    if (ui.value) { out.value = ui.value(); }
    ['min', 'max', 'step', 'digits', 'unit', 'placeholder', 'most', 'options', 'glyph', 'picture', 'mixed', 'less', 'more', 'slots'].forEach(function (name) { if (ui[name] !== undefined) { out[name] = call(ui[name]); } });
    if (out.kind === 'title' || out.kind === 'note' || out.kind === 'status') { out.text = words(el); }
    return out;
  }

  /** The commands of the small bar at the element, when that finds no place: they must never be out of reach. */
  function homeless() {
    if (!D.quickbar || !D.quickbar.homeless()) { return []; }
    return D.quickbar.commands().map(function (o) {
      return { key: QUICK + o.id, kind: 'button', label: o.label, title: o.title, icon: o.icon, word: o.label, text: null, opens: !!o.menu, chevron: !!o.menu, on: null, off: !o.always && (!app.editable() || app.selected().every(function (e) { return e.locked; })), hidden: false, main: false };
    });
  }

  // ---- a popover, as the fields of a form

  /** Buttons that stand together, by their place in the group. */
  function buttonsOf(el) {
    var kids = Array.prototype.slice.call(el.children);
    if (!kids.length || !kids.every(function (k) { return k.tagName === 'BUTTON' || k.classList.contains('dt-iconrow__sep'); })) { return null; }
    return kids.filter(function (k) { return k.tagName === 'BUTTON'; });
  }

  function buttonsField(buttons, el) {
    return {
      kind: 'buttons', title: el.getAttribute('aria-label') || words(buttons[0]) || buttons[0].getAttribute('aria-label'), columns: el.classList.contains('dt-pos__grid') ? 2 : 0,
      options: buttons.map(function (b, i) { var label = words(b); return { value: String(i), text: label || b.title, icon: iconOf(b), detail: label ? null : b.title }; }),
      off: function () { return buttons.every(function (b) { return b.disabled; }); },
      value: function () { var i = buttons.findIndex(function (b) { return b.getAttribute('aria-pressed') === 'true'; }); return i < 0 ? null : String(i); },
      fill: function (v) { if (buttons[Number(v)]) { buttons[Number(v)].click(); } },
    };
  }

  /** What is in a popover or on a page of the panel (root), one below the other: [{ ui, label, hidden, pair }]. */
  function read(el, out, at, root) {
    if (el.hidden && el !== root) { at = Object.assign({}, at, { hidden: true }); }
    var add = function (ui) { out.push({ ui: ui, label: ui.label || at.label || '', hidden: !!at.hidden, pair: !!at.pair }); };
    if (el._ui) { if (el._ui.kind !== 'none') { add(el._ui); } return; }
    if (/^(INPUT|SELECT|TEXTAREA|LABEL)$/.test(el.tagName) || el.classList.contains('dt-pop__title')) { return; }
    if (el._label !== undefined) { at = Object.assign({}, at, { label: el._label }); }
    if (el.tagName === 'P') { if (words(el)) { add({ kind: 'hint', label: words(el) }); } return; }
    if (/^H\d$/.test(el.tagName)) { add({ kind: 'heading', label: words(el) }); return; }
    if (el.tagName === 'BUTTON') { add(buttonsField([el], el)); return; }
    var buttons = buttonsOf(el);
    if (buttons) { add(buttonsField(buttons, el)); return; }
    var kids = Array.prototype.slice.call(el.children);
    if (el.classList.contains('dt-sec') && kids.length === 2) {
      // "Schatten" and below it the switch "Schatten": the switch is the heading
      var first = kids[1].firstElementChild;
      if (first && first._ui && first._ui.kind === 'toggle' && first._ui.label === words(kids[0])) {
        add(Object.assign({}, first._ui, { kind: 'switch' }));
        Array.prototype.slice.call(kids[1].children, 1).forEach(function (k) { read(k, out, at, root); });
        return;
      }
    }
    if (el.classList.contains('dt-grid2')) { at = Object.assign({}, at, { pair: true }); }
    kids.forEach(function (k) { read(k, out, at, root); });
  }

  var FIELD = ['groups', 'min', 'max', 'step', 'digits', 'unit', 'placeholder', 'most', 'columns', 'exact', 'options'];

  /** [{ ui, field, hidden }]: the field as the contract has it, and who does what is asked of it. A key is the name of the field, so it stays the same when others come and go. */
  function fields(root, title) {
    var seen = {};
    var list = [];
    read(root, list, {}, root);
    return list.map(function (it) {
      var ui = it.ui;
      var name = ui.title || it.label || ui.kind;
      seen[name] = (seen[name] || 0) + 1;
      var field = { kind: ui.kind, key: name + (seen[name] > 1 ? ' ' + seen[name] : ''), label: it.label === title && list.length === 1 ? '' : it.label, title: name };
      if (it.pair || ui.pair) { field.pair = true; }
      FIELD.forEach(function (p) { if (ui[p] !== undefined) { field[p] = call(ui[p]); } });
      if (field.min === undefined && ui.kind === 'number') { field.min = -100000; }
      if (field.max === undefined && ui.kind === 'number') { field.max = 100000; }
      if (ui.colours) {
        var o = ui.colours;
        field.none = o.allowNone ? o.noneLabel || say('Keine') : null;
        field.sets = D.colors.choices(app);
        field.gradients = o.allowGradient ? D.gradient.PRESETS.map(function (p) { return { text: p[0], angle: p[1], stops: p[2].map(function (s) { return { offset: s[0], color: s[1] }; }) }; }) : null;
        field.takes = !!window.EyeDropper;
      }
      return { ui: ui, field: field, hidden: it.hidden };
    });
  }

  /** { fields, values, hidden, off } of what is in an element. */
  function form(root, title) {
    var out = { fields: [], values: {}, hidden: [], off: [] };
    fields(root, title).forEach(function (it) {
      var key = it.field.key;
      out.fields.push(it.field);
      if (it.ui.value) { out.values[key] = it.ui.value(); }
      if (it.hidden) { out.hidden.push(key); }
      if (it.ui.off && it.ui.off()) { out.off.push(key); }
    });
    return out;
  }

  function fieldOf(root, title, key) { var it = fields(root, title).find(function (f) { return f.field.key === key; }); return it && it.ui; }

  function fillField(ui, value, moving) {
    if (!ui || !ui.fill || (ui.off && ui.off())) { return; }
    var v = value === undefined ? null : value;
    ui.fill(v && v.stops ? { type: 'linear', angle: v.angle, stops: v.stops } : v, !!moving);
  }

  /** A colour from the screen. */
  function takeColour(ui) {
    if (!ui || !window.EyeDropper) { return Promise.resolve(); }
    return new window.EyeDropper().open().then(function (r) { var c = D.colors.normHex(r.sRGBHex); if (c) { ui.fill(c, false); } }, function () { /* cancelled */ });
  }

  // ---- a menu

  function entries(items) {
    return items.map(function (it) {
      if (it.type === 'separator') { return null; }
      return {
        label: it.label, header: it.type === 'header', icon: it.icon || null, checked: !!it.checked, disabled: !!it.disabled, reason: typeof it.disabled === 'string' ? it.disabled : it.title || null, danger: !!it.danger, shortcut: it.shortcut || null,
        items: it.submenu ? entries(shown(it.submenu)) : null,
      };
    });
  }

  function shown(items) { return items.filter(function (it) { return it && !it.hidden; }); }

  /** Does what an entry of a menu does: at has its places from the outside in. */
  function choose(items, at) {
    var item = null;
    (at || []).forEach(function (i) { item = items[i]; items = item && item.submenu ? shown(item.submenu) : []; });
    if (item && !item.disabled && item.run) { item.run(); }
  }

  // ---- all of it

  function describe() {
    var parts = app.doc ? D.toolbar.parts() : null;
    var all = function (list) { return list.map(function (el) { return el.classList.contains('dt-ctx__sep') ? null : control(el); }); };
    return {
      n: done, kind: parts ? parts.kind : '', mode: !!parts && parts.mode, row: parts ? all(parts.bar) : [], leave: parts ? parts.leave.map(D.toolbar.keyOf) : [], rest: parts ? all(parts.fixed).concat(homeless()) : [],
      form: open ? Object.assign({ id: open.id, key: open.key, title: open.title, width: open.width || 280 }, form(open.el, open.title)) : null, menu: menu ? { id: menu.id, key: menu.key, items: entries(menu.items) } : null,
    };
  }

  var small = null;
  var isAsked = false;
  /** Many things change at once: one description for all of them, when everybody who hears of a change has done his part. */
  function tell() {
    // the small bar at the element comes with the design; when it finds no place its commands stand in "Mehr"
    if (!small && D.quickbar.element()) { small = D.quickbar.element(); watch.observe(small, { attributes: true, attributeFilter: ['class', 'data-set'] }); }
    if (isAsked) { return; }
    isAsked = true;
    Promise.resolve().then(function () { isAsked = false; host.send('options', describe()); });
  }

  // ================================================================================================ what the editor opens

  function keyFor(anchor) { return anchor === quick ? place && place.key : D.toolbar.keyOf(anchor); }

  // the commands of the small bar open their menu at something: it stands for their entry in "Mehr"
  var quick = D.el('button', { type: 'button', hidden: true });
  bar.appendChild(quick);

  function draws(anchor) { return !!anchor && bar.contains(anchor); }

  D.native = {
    draws: draws,
    tell: tell,
    describe: describe,
    form: form,
    fill: function (root, title, key, value, moving) { fillField(fieldOf(root, title, key), value, moving); },
    take: function (root, title, key) { return takeColour(fieldOf(root, title, key)); },
    words: words,
    iconOf: iconOf,
    entries: entries,
    shown: shown,
    choose: choose,
    /** Something the page draws itself (the icons to choose from) belongs to a button of the window: right below the row, where that button stands. */
    placeOf: function (anchor) {
      if (!draws(anchor)) { return null; }
      var x = place && place.key === keyFor(anchor) ? place.x : 8;
      var width = place && place.key === keyFor(anchor) ? place.width : 0;
      return { left: x, right: x + width, width: width, top: 0, bottom: 0, height: 0 };
    },
    popover: function (el, anchor, o) {
      open = { id: 'p' + (++made), key: keyFor(anchor), el: el, title: o.title || '', width: o.width || 0 };
      watch.observe(el, WATCHED);
      tell();
    },
    closed: function (el) { if (open && open.el === el) { open = null; tell(); } },
    menu: function (items, anchor) {
      menu = { id: 'm' + (++made), key: keyFor(anchor), items: shown(items) };
      tell();
      return { close: D.native.closeMenu, el: null };
    },
    closeMenu: function () { if (menu) { menu = null; tell(); } },
    /** "Position", "Effekte", "Anpassen": in the window they open at their button. False when that is not there. */
    page: function (d) {
      if (D.side) { return false; }      // the column of the window has room for them
      var button = D.toolbar.control(d.title);
      if (!button) { return false; }
      D.popover.open(button, function (el) {
        var cleanups = [];
        var clean = function () { cleanups.forEach(function (fn) { fn(); }); cleanups = []; D.empty(el); };
        var build = function () { clean(); d.build(el, api); tell(); };
        var api = {
          app: app, host: el, def: d,
          on: function (name, fn) { app.on(name, fn); cleanups.push(function () { app.off(name, fn); }); return fn; },
          rebuild: function () { if (open && open.el === el) { build(); } },
          setTitle: function () { },
          cleanup: function (fn) { cleanups.push(fn); },
        };
        el._cleanup = clean;
        build();
      }, { title: d.title, width: 320 });
      return true;
    },
  };

  // ================================================================================================ what the window orders

  function find(key) { return key.indexOf(QUICK) === 0 ? null : D.toolbar.control(key); }

  var ORDERS = {
    /** A control was pressed; part: of the size "less" or "more", of a slot its number, with "menu" behind it for its menu. */
    press: function (o) {
      place = { key: o.key, x: o.x || 0, width: o.width || 0 };
      if (o.key.indexOf(QUICK) === 0) {
        var command = homeless().length ? D.quickbar.commands().find(function (c) { return QUICK + c.id === o.key; }) : null;
        if (command) { D.popover.close(); command.run(quick); }
        return;
      }
      var el = find(o.key);
      if (!el || el.disabled) { return; }
      if (el._ui && el._ui.press) { el._ui.press(o.part || ''); } else { el.click(); }
    },
    /** A field has another value: of a form, or of the row itself. */
    fill: function (o) {
      var el = o.form ? null : find(o.key);
      fillField(o.form ? open && open.id === o.form && fieldOf(open.el, open.title, o.key) : el && el._ui, o.value, o.moving);
    },
    /** The window has closed the flyout or the menu. */
    close: function (o) {
      if (open && open.id === o.id) { D.popover.close(); }
      if (menu && menu.id === o.id) { menu = null; }
    },
    /** An entry of the menu, by its places from the outside in: [2, 0]. */
    choose: function (o) {
      if (!menu || menu.id !== o.id) { return; }
      var items = menu.items;
      menu = null;
      choose(items, o.at);
    },
    /** A colour from the screen, for the field of the form. */
    take: function (o) {
      takeColour(open && open.id === o.form ? fieldOf(open.el, open.title, o.key) : null).then(tell);
    },
  };

  host.on('option', function (data) {
    var o = JSON.parse(data);
    // whatever happens the window hears that its order was dealt with
    try { if (ORDERS[o.do]) { ORDERS[o.do](o); } } finally { done = o.n; tell(); }
  });

  // ================================================================================================ pictures the window cannot make: letters in their own font, effects, the pictures of a strip

  var SCALE = 2;

  function canvasOf(width, height) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(width * SCALE));
    c.height = Math.max(1, Math.round(height * SCALE));
    return c;
  }

  function blobOf(c) { return new Promise(function (resolve) { c.toBlob(resolve, 'image/png'); }); }

  var PICTURES = {
    /** The name of a family, in its own letters: only where something is drawn counts, the window gives it the colour of its text. */
    font: function (family) {
      var css = '17px "' + family.replace(/["\\]/g, ' ') + '", sans-serif';
      return document.fonts.load(css, family).catch(function () { /* the letters of the system */ }).then(function () {
        var probe = document.createElement('canvas').getContext('2d');
        probe.font = css;
        var c = canvasOf(Math.min(260, Math.ceil(probe.measureText(family).width) + 4), 26);
        var g = c.getContext('2d');
        g.scale(SCALE, SCALE);
        g.font = css;
        g.textBaseline = 'middle';
        g.fillText(family, 1, 13.5);
        return blobOf(c).then(function (blob) { return { blob: blob, mask: true }; });
      });
    },
    /** key|weight|family */
    effect: function (rest) {
      var at = rest.split('|');
      return window.DtEngine.rasterize(D.effects.sample(app, at[0], at.slice(2).join('|'), Number(at[1])), null, { fonts: app.fonts, dpi: 72, maxWidth: 72 * SCALE, idPrefix: 'np' + at[0] }).then(function (blob) { return { blob: blob, mask: false }; });
    },
    asset: function (key) {
      var asset = app.assetByKey(key);
      var img = new Image();
      img.src = asset ? asset.url : '/media/' + encodeURIComponent(key);
      return img.decode().then(function () {
        var c = canvasOf(28, 28);
        var by = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
        c.getContext('2d').drawImage(img, (c.width - img.naturalWidth * by) / 2, (c.height - img.naturalHeight * by) / 2, img.naturalWidth * by, img.naturalHeight * by);
        return blobOf(c).then(function (blob) { return { blob: blob, mask: false }; });
      });
    },
  };

  var running = 0;
  var waiting = [];      // what was asked for together, the newest at the end
  var askedAt = 0;

  /** What the engine draws takes a while: a few at a time, and first what the window has asked for last. That is what somebody sees now. */
  function queued(make) {
    return new Promise(function (resolve, reject) {
      if (!waiting.length || performance.now() - askedAt > 60) { waiting.push([]); }
      askedAt = performance.now();
      waiting[waiting.length - 1].push(function () { return Promise.resolve().then(make).then(resolve, reject); });
      pump();
    });
  }
  function pump() {
    while (running < 3 && waiting.length) {
      var batch = waiting[waiting.length - 1];
      var make = batch.shift();
      if (!batch.length) { waiting.pop(); }
      running++;
      make().then(next, next);
    }
  }
  function next() { running--; pump(); }

  D.native.pictures = PICTURES;
  D.native.queued = queued;
  D.native.SCALE = SCALE;
  D.native.canvasOf = canvasOf;
  D.native.blobOf = blobOf;

  /** "font:Inter": the window needs it now. What cannot be drawn is not sent, the window has the words. */
  host.on('picture', function (name) {
    var at = name.indexOf(':');
    var make = PICTURES[name.slice(0, at)];
    if (!make) { return; }
    make(name.slice(at + 1)).then(function (made) { if (made.blob) { host.send('picture', { name: name, blob: made.blob, scale: SCALE, mask: made.mask }); } }).catch(function () { /* the words stay */ });
  });

  // ================================================================================================ when something may have changed

  var WATCHED = { attributes: true, childList: true, characterData: true, subtree: true };
  var watch = new MutationObserver(tell);
  document.getElementById('dt-ds').classList.add('is-row-away');   // designer.css: the row of the page is hidden
  watch.observe(bar, WATCHED);
  ['doc', 'selection', 'page', 'readonly', 'fonts', 'assets', 'textrange', 'rendered'].forEach(function (what) { app.on(what, tell); });
  tell();
})();
