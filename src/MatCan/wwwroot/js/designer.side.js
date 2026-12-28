/* MatCan editor: the column at the left in the window of a program (docs/HOST.md, "The column"). The program draws the areas and what is in them; both are still built here, once, by designer.panels.js and
   the panels, only hidden. This file reads them from the elements: search fields, chips, lists, headings, buttons and hints are known as they are, a tile and its grid say themselves what they are
   (D.ui.tile, D.ui.tiles). A page of the panel (Position, Effekte, Anpassen) is a form like a flyout of the row. What nobody could draw from a description (KI, Kommentare, Fotos) stays a page:
   PAGES below; then the panel of the page is seen beside the areas of the window.
   What somebody does in the window comes back as an order. A tile can be dragged out of the window: the window says where the pointer is, the page draws what hangs on it and drops it.
   In a browser there is no DtHost and nothing happens here. D.side = { tell(), describe() }. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var host = window.DtHost;
  if (!D || !D.app || !D.native || (host.native || []).indexOf('side') < 0) { return; }

  var app = D.app;
  var root = document.getElementById('dt-ds');
  var rail = document.getElementById('dt-rail');
  var panel = document.getElementById('dt-panel');
  var body = document.getElementById('dt-panel-body');
  var words = D.native.words;
  /** What the page draws itself, in the place of the column. */
  var PAGES = ['ai', 'comments', 'photos'];

  var done = 0;            // the last order that was carried out
  var last = '';           // what was said last, without its number
  var carried = null;      // what hangs on the pointer: { move, end, cancel }

  // ================================================================================================ reading the elements

  function iconOf(el) { var i = D.native.iconOf(el); return i ? i.replace('#mat-i-', '') : null; }

  function areas() {
    return D.$$('.dt-rail__btn', rail).map(function (b) {
      var badge = D.$('.dt-rail__badge', b);
      return {
        id: b.getAttribute('data-panel'), label: words(D.$('.dt-rail__label', b)), title: b.title, icon: iconOf(b), hidden: b.hidden,
        badge: badge && !badge.hidden ? words(badge) : null, accent: !!badge && badge.classList.contains('dt-rail__badge--accent'),
      };
    });
  }

  /** What a list of the page itself says of itself (D.ui.select says it with D.ui.tell). */
  function listOf(el) {
    return {
      kind: 'list', title: el.getAttribute('aria-label') || '', options: Array.prototype.map.call(el.options, function (o) { return { value: o.value, text: o.text }; }), off: function () { return el.disabled; },
      value: function () { return el.value; }, fill: function (v) { el.value = v; el.dispatchEvent(new Event('change')); },
    };
  }

  /**
   * What is in the panel, one below the other: [{ block, el, ... }]. block is what the window hears, the rest is who does what is asked of it: press(variant), fill(value), items: { key: tile }.
   */
  function read(el, out, at) {
    if (el.hidden) { return; }
    var ui = el._ui;
    // what lies in a card is called after it
    var add = function (block, own) { block.key = (at.card || '') + block.key; out.push(Object.assign({ block: block, el: el }, own)); };
    var click = function () { el.click(); };
    if (ui && ui.kind === 'none') { return; }
    if (ui && ui.kind === 'tiles') { add({ kind: 'tiles', key: 'tiles:' + at.section, columns: ui.columns, look: ui.look, turns: !!ui.turns }, tilesOf(el)); rest(el, out, at); return; }
    if (ui && ui.kind === 'more') {
      var grid = out.slice().reverse().find(function (it) { return it.block.kind === 'tiles'; });
      if (grid && ui.has()) { grid.block.more = true; grid.load = ui.load; }
      return;
    }
    if (ui && ui.kind === 'layers') { add({ kind: 'layers', key: 'layers', rows: ui.rows(), off: ui.off() }, { layers: ui }); return; }
    if (ui && ui.kind === 'step') { add({ kind: 'step', key: 'step', text: ui.text(), back: ui.back(), on: ui.on() }, { press: ui.press }); return; }
    if (ui && ui.kind === 'picture') { add({ kind: 'picture', key: 'picture', picture: ui.picture(), icon: 'image', text: ui.text }, {}); buttons(ui.buttons, add); return; }
    if (ui && ui.kind === 'card') {
      var inside = [];
      ui.inside.forEach(function (k) { if (k) { read(k, inside, Object.assign({}, at, { card: (at.card || '') + ui.key + '/' })); } });
      add({ kind: 'card', key: ui.key, title: ui.title, tag: ui.tag, detail: ui.detail, label: ui.label, open: ui.open, action: ui.action, icon: ui.icon }, { press: ui.press, inside: inside });
      return;
    }
    if (ui && (ui.kind === 'text' || ui.kind === 'lines')) { add({ kind: 'form', key: 'form', form: D.native.form(el, '') }, { form: el }); return; }
    if (el.classList.contains('dt-fieldform')) {
      var wrong = D.$('.dt-field__error', el);
      add({ kind: 'form', key: 'form', form: D.native.form(el, ''), wrong: wrong && !wrong.hidden ? words(wrong) : null, first: el.tagName === 'FORM' }, { form: el, enter: function () { D.$('.dt-fieldform__buttons .mat-btn--primary', el).click(); } });
      buttons(D.$$('.dt-fieldform__buttons button', el), add);
      return;
    }
    if (el.classList.contains('dt-data__lists') || el.classList.contains('dt-field__actions')) { buttons(Array.prototype.filter.call(el.children, function (k) { return !k.hidden; }), add); return; }
    if (el.classList.contains('mat-alert')) {
      var does = {};
      add({
        kind: 'alert', key: 'alert:' + words(D.$('strong', el)), title: words(D.$('strong', el)), lines: D.$$('li', el).map(function (li, i) {
          var b = does[i] = D.$('button', li);
          return { text: words(b ? li.firstElementChild : li), action: b && !b.disabled ? words(b) : null };
        }),
      }, { press: function (i) { if (does[i]) { does[i].click(); } } });
      return;
    }
    if (el.classList.contains('dt-pbar--row')) {
      // what somebody can do with all of what follows stands at the end of its heading
      var more = D.$('button', el);
      add({ kind: 'heading', key: 'heading:' + words(D.$('h3', el)), title: words(D.$('h3', el)), detail: words(D.$('.dt-pane__count', el)) || null, action: more && !more.disabled ? words(more) : null, label: null }, { press: function () { if (more) { more.click(); } } });
      return;
    }
    if (ui && ui.kind === 'drop') { add({ kind: 'drop', key: 'drop', icon: ui.icon, title: ui.title, text: ui.text, off: ui.off() }); return; }
    if (el.tagName === 'SELECT' && !ui) { ui = listOf(el); }
    if (ui && (ui.kind === 'chips' || ui.kind === 'list')) {
      add({ kind: ui.kind, key: ui.kind + ':' + ui.title, title: ui.title, label: at.label || null, options: ui.options, value: ui.value(), pair: !!at.pair, off: !!(ui.off && ui.off()) }, { fill: ui.fill });
      return;
    }
    if (el.tagName === 'INPUT') {
      if (el.type === 'search') { add({ kind: 'search', key: 'search', title: el.placeholder, value: el.value }, { fill: function (v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } }); }
      return;
    }
    if (el.classList.contains('dt-backbtn')) { add({ kind: 'back', key: 'back:' + words(D.$('.dt-backbtn__title', el)), title: words(D.$('.dt-backbtn__title', el)), detail: words(D.$('.dt-backbtn__count', el)), label: el.getAttribute('aria-label') }, { press: click }); return; }
    if (el.classList.contains('dt-psec__head')) {
      var all = D.$('.dt-linkbtn', el);
      add({ kind: 'heading', key: 'heading:' + words(D.$('h3', el)), title: words(D.$('h3', el)), action: all ? words(all) : null, label: all ? all.getAttribute('aria-label') : null }, { press: function () { if (all) { all.click(); } } });
      return;
    }
    if (/^H\d$/.test(el.tagName)) { add({ kind: 'heading', key: 'heading:' + words(el), title: words(el), small: el.tagName === 'H4', centred: !!at.centred }); return; }
    if (el.tagName === 'P') {
      var links = {};
      var parts = Array.prototype.map.call(el.childNodes, function (n, i) {
        if (n.tagName !== 'A') { return { text: n.textContent }; }
        links[i] = n;
        return { text: n.textContent, link: String(i) };
      });
      if (words(el)) { add({ kind: 'hint', key: 'hint:' + words(el), parts: parts, centred: !!at.centred }, { press: function (i) { if (links[i]) { links[i].click(); } } }); }
      return;
    }
    if (el.classList.contains('dt-palette')) {
      var swatches = D.$$('.dt-swatch', el);
      add({ kind: 'colours', key: 'colours', colours: swatches.map(function (s) { return { key: s.getAttribute('data-colour'), title: s.title }; }), off: swatches.every(function (s) { return s.disabled; }) },
        { press: function (c) { var s = swatches.find(function (x) { return x.getAttribute('data-colour') === c; }); if (s) { s.click(); } } });
      return;
    }
    if (el.tagName === 'BUTTON' || (el.tagName === 'A' && el.classList.contains('mat-btn'))) {
      add({ kind: 'button', key: 'button:' + (words(el) || el.title), text: words(el) || el.title, title: el.title || null, icon: iconOf(el), main: el.classList.contains('mat-btn--primary'), quiet: el.classList.contains('mat-btn--ghost'), centred: !!at.centred, off: !!el.disabled }, { press: click });
      return;
    }
    if (el.tagName === 'svg') { if (at.centred) { add({ kind: 'icon', key: 'icon', icon: iconOf(el.parentNode) }); } return; }
    if (el.hasAttribute('data-section')) { at = Object.assign({}, at, { section: el.getAttribute('data-section') }); }
    if (el._label) { at = Object.assign({}, at, { label: el._label }); }
    if (el.classList.contains('dt-pempty')) { at = Object.assign({}, at, { centred: true }); }
    if (el.classList.contains('dt-tplfilters')) { at = Object.assign({}, at, { pair: true }); }
    Array.prototype.forEach.call(el.children, function (k) { read(k, out, at); });
  }

  /** Buttons that stand beside each other. */
  function buttons(all, add) {
    if (!all.length) { return; }
    var key = function (b) { return words(b) || b.title; };
    add({ kind: 'buttons', key: 'buttons', buttons: all.map(function (b) { return { key: key(b), text: words(b), title: b.title || null, icon: iconOf(b), main: b.classList.contains('mat-btn--primary'), danger: b.classList.contains('dt-actions__danger'), off: !!b.disabled }; }) },
      { press: function (what) { var b = all.find(function (x) { return key(x) === what; }); if (b) { b.click(); } } });
  }

  /** What stands in a grid and is no tile: "Alle Formate zeigen", "Nichts gefunden". */
  function rest(grid, out, at) { Array.prototype.forEach.call(grid.children, function (k) { if (!k._ui || k._ui.kind !== 'tile') { read(k, out, at); } }); }

  function tilesOf(grid) {
    var seen = {};
    var items = {};
    var list = [];
    Array.prototype.forEach.call(grid.children, function (el) {
      var ui = el._ui;
      if (!ui || ui.kind !== 'tile' || el.hidden) { return; }
      var it = ui.of();
      seen[it.key] = (seen[it.key] || 0) + 1;
      if (seen[it.key] > 1) { it.key += ' ' + seen[it.key]; }
      it.off = ui.off ? ui.off() : !!el.disabled;
      items[it.key] = el;
      list.push(it);
    });
    return { list: list, items: items };
  }

  /** The blocks of the panel that is open, each with a key of its own. */
  function blocks() {
    var out = [];
    Array.prototype.forEach.call(body.children, function (k) { read(k, out, { section: '' }); });
    return named(out);
  }

  function named(out) {
    var seen = {};
    // a grid with nothing in it says nothing
    out = out.filter(function (it) { return it.block.kind !== 'tiles' || it.list.length; });
    out.forEach(function (it) {
      var b = it.block;
      seen[b.key] = (seen[b.key] || 0) + 1;
      if (seen[b.key] > 1) { b.key += ' ' + seen[b.key]; }
      if (it.list) { b.items = it.list; }
      if (it.inside) { it.inside = named(it.inside); b.blocks = it.inside.map(function (one) { return one.block; }); }
    });
    return out;
  }

  function describe() {
    var id = app.doc ? D.panels.current() : null;
    var out = { areas: areas(), current: null, off: !!D.$('dialog[open]'), panel: null };
    var pressed = D.$('.dt-rail__btn.is-active', rail);
    if (!id) { return out; }
    out.current = pressed ? pressed.getAttribute('data-panel') : id;
    var isPage = PAGES.indexOf(id) >= 0;
    var title = words(document.getElementById('dt-panel-title'));
    out.panel = { id: id, title: title, back: panel.classList.contains('is-page'), isPage: isPage, place: id, form: null, blocks: null };
    if (isPage) { return out; }
    if (out.panel.back) { out.panel.form = D.native.form(body, title); return out; }
    out.panel.blocks = blocks().map(function (it) { return it.block; });
    // the window begins at the top again when this is another one
    out.panel.place = [id].concat(out.panel.blocks.filter(function (b) { return b.kind === 'back' || b.kind === 'search' || b.kind === 'list'; }).map(function (b) { return b.kind === 'back' ? b.title : b.value; })).join('|');
    return out;
  }

  var isAsked = false;
  var isChanged = false;
  /** Many things change at once: one description for all of them. A column in which nothing has changed (a tile is on its way) is not described again, only the order is answered. */
  function tell(only) {
    if (only !== true) { isChanged = true; }
    if (isAsked) { return; }
    isAsked = true;
    Promise.resolve().then(function () {
      isAsked = false;
      var now = isChanged ? describe() : null;
      if (now && !now.areas.length) { return; }      // the page is still being built: that comes here again
      var text = now ? JSON.stringify(now) : last;
      isChanged = false;
      if (text === last) { host.send('side', { n: done, same: true }); return; }
      last = text;
      root.classList.toggle('is-panel-away', !now.panel || !now.panel.isPage);
      host.send('side', Object.assign({ n: done }, now));
    });
  }

  // ================================================================================================ what the window orders

  function find(key) {
    var in_ = function (list) { var found = null; list.some(function (it) { found = it.block.key === key ? it : it.inside ? in_(it.inside) : null; return !!found; }); return found; };
    return in_(blocks()) || {};
  }

  /** The layers, when they are there and can be changed. */
  function layersOf(o) { var it = find(o.key); return it.layers && !it.block.off ? it.layers : null; }

  /** A tile, by the key of its grid and its own. */
  function tileOf(o) {
    var el = (find(o.key).items || {})[o.item];
    return el && !(el._ui.off ? el._ui.off() : el.disabled) ? el : null;
  }

  var ORDERS = {
    area: function (o) { D.panels.toggle(o.id); },
    close: function () { D.panels.close(); },
    back: function () { D.panels.back(); },
    /** A button, a link of a hint (part), a colour (part), a tile (item) in one of its variants (part), or a layer (item) and what is done with it (part). Enter in a field of a form: part "enter". */
    press: function (o) {
      var it = find(o.key);
      if (it.layers) { it.layers.press(o.item, o.part); return; }
      if (o.part === 'enter' && it.enter) { it.enter(); return; }
      if (o.item === undefined || o.item === null) { if (it.press && !it.block.off) { it.press(o.part); } return; }
      var el = tileOf(o);
      if (!el) { return; }
      if (el._ui.press) { el._ui.press(o.part); } else { el.click(); }
    },
    /** A tile shows another one of its variants from now on. */
    turn: function (o) { var el = tileOf(o); if (el && el._ui.turn) { el._ui.turn(o.part); } },
    /** A layer goes above or below another one, or into a group. */
    move: function (o) { var layers = layersOf(o); if (layers) { layers.move(o.item, o.to, o.where); } },
    /** Another value: of the search, chips, a list, or a field (item) of a form; the name of a layer (item). */
    fill: function (o) {
      if (o.form) { if (D.panels.current() === o.form) { D.native.fill(body, words(document.getElementById('dt-panel-title')), o.key, o.value, o.moving); } return; }
      var it = find(o.key);
      if (it.layers) { if (layersOf(o)) { it.layers.rename(o.item, o.value); } return; }
      if (it.form) { D.native.fill(it.form, '', o.item, o.value, o.moving); return; }
      if (it.fill && !it.block.off) { it.fill(o.value === null || o.value === undefined ? '' : o.value); }
    },
    take: function (o) { if (D.panels.current() === o.form) { D.native.take(body, words(document.getElementById('dt-panel-title')), o.key).then(tell); } },
    /** The end of a grid has come into view. */
    more: function (o) { var it = find(o.key); if (it.load) { it.load(); } },
    drag: function (o) {
      if (o.phase === 'start') {
        if (carried) { carried.cancel(); }
        var el = app.editable() ? tileOf(o) : null;
        var options = el && (el._ui.drag ? el._ui.drag(o.part) : el._drag);
        carried = options && options.onDrop ? D.dnd.carry(options) : null;
      }
      if (!carried) { return; }
      if (o.phase === 'end' || o.phase === 'cancel') {
        var it = carried;
        carried = null;
        if (o.phase === 'end') { it.end(o.x, o.y); } else { it.cancel(); }
      } else { carried.move(o.x, o.y); }
    },
  };

  host.on('side', function (data) {
    var o = JSON.parse(data);
    // whatever happens the window hears that its order was dealt with
    try { if (ORDERS[o.do]) { ORDERS[o.do](o); } } finally { done = o.n; tell(o.do === 'drag' && o.phase !== 'end'); }
  });

  // the page may have the keys while something is dragged out of the window
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape' || !carried) { return; }
    carried.cancel();
    carried = null;
    ev.preventDefault();
    ev.stopPropagation();
  }, true);

  /** Files dropped on the column: like those dropped on the box of the panel. */
  host.on('files', function (files) { if (D.dialogs && D.dialogs.takeFiles(files)) { return; } if (app.editable() && files.length) { D.io.takeFiles(files); } });

  // ================================================================================================ pictures of the tiles

  var SCALE = D.native.SCALE;
  var PICTURES = D.native.pictures;
  var queued = D.native.queued;

  /** Something drawn into a box of so many px, as large as it fits. */
  function boxed(img, width, height, box) {
    var by = Math.min(box / width, box / height);
    var c = D.native.canvasOf(width * by, height * by);
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return D.native.blobOf(c);
  }

  D.native.boxed = boxed;

  /** The picture at an address, once it is here. Not img.decode(): that waits for the next frame, and a page behind a window has few. */
  function loaded(address, prepare) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      if (prepare) { prepare(img); }
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error(address)); };
      img.src = address;
    });
  }

  D.native.loaded = loaded;

  function drawn(doc, options) {
    return window.DtEngine.rasterize(doc, null, Object.assign({ fonts: app.fonts, assetUrl: app.assetUrl, icon: D.icons.body, background: false, dpi: 300 }, options)).then(function (blob) { return { blob: blob, mask: false }; });
  }

  /** An icon, as a shape in the colour of the text. */
  PICTURES.icon = function (name) {
    return D.icons.load().then(function () {
      var svg = D.iconSvg(name);
      if (!svg.childNodes.length) { return { blob: null }; }
      var size = svg.viewBox.baseVal;
      var by = Math.min(32 / size.width, 32 / size.height);
      svg.setAttribute('width', String(size.width * by * SCALE));
      svg.setAttribute('height', String(size.height * by * SCALE));
      var img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      return img.decode().then(function () { return boxed(img, size.width, size.height, 32); }).then(function (blob) { return { blob: blob, mask: true }; });
    });
  };
  /** size:key, a file of the library or a saved picture of a template. */
  PICTURES.media = function (rest) {
    var at = rest.indexOf(':');
    var key = rest.slice(at + 1);
    return queued(function () {
      // a drawing without a size of its own has none here either
      return loaded(D.mediaUrls[key] || '/media/' + encodeURIComponent(key)).then(function (img) { return boxed(img, img.naturalWidth || 100, img.naturalHeight || 100, Number(rest.slice(0, at))); }).then(function (blob) { return { blob: blob, mask: false }; });
    });
  };
  PICTURES.kind = function (kind) {
    return queued(function () {
      var spec = D.tileSpec(kind);
      var w = spec.w || 100;
      var h = spec.h || 100;
      return drawn({ schema: 2, unit: 'mm', width: w, height: h, pages: [{ elements: [Object.assign({ id: 'e1', x: 0, y: 0, w: w, h: h }, spec.element)] }] }, { mode: spec.mode, maxWidth: 72 * SCALE, idPrefix: 'sk' + kind.replace(/\W/g, '') });
    });
  };
  PICTURES.combo = function (id) { return queued(function () { return drawn(D.textCombos.sample(id), { maxWidth: 150 * SCALE, idPrefix: 'sc' + id }); }); };
  PICTURES.template = function (id) {
    return queued(function () {
      return D.templates.sample(Number(id)).then(function (doc) {
        var area = window.DtEngine.previewArea(doc, 'front');
        return window.DtEngine.rasterize(doc, window.DtEngine.sampleValues(doc), { preview: 'front', maxWidth: Math.round(150 * SCALE * Math.min(1, area.w / area.h * 4 / 3)), dpi: 300, assetUrl: app.assetUrl, fonts: app.fonts, icon: D.icons.body, idPrefix: 'st' + id });
      }).then(function (blob) { return { blob: blob, mask: false }; });
    });
  };
  /** size|weight|family|words: a line in its own letters. */
  PICTURES.line = function (rest) {
    var at = rest.split('|');
    var size = Number(at[0]);
    var text = at.slice(3).join('|');
    var css = at[1] + ' ' + size + 'px "' + at[2].replace(/["\\]/g, ' ') + '", sans-serif';
    return document.fonts.load(css, text).catch(function () { /* the letters of the system */ }).then(function () {
      var probe = document.createElement('canvas').getContext('2d');
      probe.font = css;
      var c = D.native.canvasOf(Math.min(600, Math.ceil(probe.measureText(text).width) + 4), Math.ceil(size * 1.4));
      var g = c.getContext('2d');
      g.scale(SCALE, SCALE);
      g.font = css;
      g.textBaseline = 'middle';
      g.fillText(text, 1, size * 0.72);
      return D.native.blobOf(c).then(function (blob) { return { blob: blob, mask: true }; });
    });
  };

  // ================================================================================================ when something may have changed

  D.side = { tell: tell, describe: describe };
  root.classList.add('is-side-away', 'is-panel-away');   // designer.css: areas and panel of the page are hidden
  var watch = new MutationObserver(function () { tell(); });
  watch.observe(rail, { attributes: true, childList: true, characterData: true, subtree: true });
  watch.observe(panel, { attributes: true, childList: true, characterData: true, subtree: true });
  // a question of the page is answered before anything else
  watch.observe(document.body, { childList: true });
  new MutationObserver(function () { tell(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  ['panel', 'readonly', 'brand'].forEach(function (what) { app.on(what, tell); });
  // numbers and switches of a form change without a change of the elements
  ['doc', 'selection', 'textrange'].forEach(function (what) { app.on(what, function () { if (panel.classList.contains('is-page') || !last) { tell(); } }); });
  tell();
})();
