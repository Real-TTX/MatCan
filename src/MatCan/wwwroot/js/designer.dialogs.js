/* MatCan editor: dialogs, questions and menus in the window of a program (docs/HOST.md, "Dialogs, questions and menus"). A dialog is still built here, once, by D.dialog.show, and not shown: the window draws
   it from a description, and what somebody does there comes back as an order. So are the browser of the pictures (dt-media.js), sharing (share.js), where a copy goes (movepicker.js) and more fonts
   (dt-fonts-more.js), which say themselves what is in them, and so are the questions of MatUi. A menu that
   opens at a point of the page is a menu of the window. What nobody could draw from a description (D.dialog.show({ page: true })) stays a dialog of the page.
   In a browser there is no DtHost and nothing happens here.
   D.dialogs = { add(dialog, what), menu(items, options), closeMenu(), takeFiles(files), tell(), describe() }. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var host = window.DtHost;
  if (!D || !D.app || !D.native || (host.native || []).indexOf('dialogs') < 0) { return; }

  var done = 0;            // the last order that was carried out
  var made = 0;            // dialogs and menus are counted: an order for one that has gone does nothing
  var last = '';           // what was said last, without its number
  var open = [];           // the dialogs the window draws, in the order they were opened: { id, el, what, problem }
  var menu = null;         // { id, x, y, items, onClose }

  // ================================================================================================ what is open

  function describe() {
    return {
      dialogs: open.map(function (d) {
        var w = d.what;
        return Object.assign({ id: d.id, title: w.title, icon: w.icon || null, form: null, head: null, blocks: null, status: null, narrow: false, drops: !!w.files, buttons: [], problem: d.problem }, w.of());
      }),
      menu: menu ? { id: menu.id, x: menu.x, y: menu.y, items: D.native.entries(menu.items) } : null,
    };
  }

  var isAsked = false;
  function tell() {
    if (isAsked) { return; }
    isAsked = true;
    Promise.resolve().then(function () {
      isAsked = false;
      var now = describe();
      var text = JSON.stringify(now);
      if (text === last) { host.send('dialogs', { n: done, same: true }); return; }
      last = text;
      host.send('dialogs', Object.assign({ n: done }, now));
    });
  }

  /**
   * A dialog the window draws, before it is opened. what: { title, icon, of() (its form or its blocks, its buttons: docs/HOST.md), press(key, part, item), fill(key, value, moving, item), more(key),
   * files(list) when some can be dropped on it }.
   */
  function add(el, what) {
    var d = { id: 'd' + (++made), el: el, what: what, problem: null };
    el.classList.add('is-away');     // designer.css
    open.push(d);
    watch.observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
    el.addEventListener('close', function () { open.splice(open.indexOf(d), 1); tell(); });
    tell();
  }

  /** What stands in a dialog of D.dialog.show. */
  function shown(o, body, foot) {
    var all = function () { return D.$$('button', foot); };
    return {
      title: o.title || '', icon: o.icon,
      of: function () {
        return {
          form: o.blocks ? null : D.native.form(body, ''), blocks: o.blocks ? o.blocks() : null, narrow: !!o.blocks,
          buttons: all().map(function (b) {
            var own = (o.buttons || []).find(function (x) { return String(x.value) === b.getAttribute('data-value'); }) || {};
            var look = b.classList.contains('mat-btn--primary') ? 'main' : b.classList.contains('mat-btn--danger') ? 'danger' : null;
            return { key: b.getAttribute('data-value'), text: D.native.words(b), icon: D.native.iconOf(b), look: look, off: b.disabled, aside: !!own.copy, copy: own.copy && !b.disabled ? own.copy() : null, done: own.done || null };
          }),
        };
      },
      press: function (key, part, item) {
        if (o.pressed && o.pressed(key, part, item)) { return; }
        var b = all().find(function (x) { return x.getAttribute('data-value') === key; });
        if (b) { b.click(); }
      },
      fill: function (key, value, moving) { D.native.fill(body, '', key, value, moving); },
    };
  }

  function closeMenu() {
    var m = menu;
    if (!m) { return; }
    menu = null;
    tell();
    if (m.onClose) { m.onClose(); }
  }

  D.dialogs = {
    add: add,
    shown: shown,
    tell: tell,
    describe: describe,
    /** A menu at a point of the page ({ x, y }) or below something of it ({ anchor }). */
    menu: function (items, o) {
      var r = o.anchor ? o.anchor.getBoundingClientRect() : { left: o.x || 0, bottom: o.y || 0 };
      menu = { id: 'c' + (++made), x: Math.round(r.left), y: Math.round(r.bottom), items: D.native.shown(items), onClose: o.onClose };
      tell();
      return { close: closeMenu, el: null };
    },
    closeMenu: closeMenu,
    /** Files that were dropped on the window or pasted there; true when a dialog has taken them. */
    takeFiles: function (files) {
      var top = open[open.length - 1];
      if (!top || !top.what.files) { return false; }
      top.what.files(files);
      return true;
    },
  };

  // ================================================================================================ what the window orders

  function find(id) { return open.find(function (d) { return d.id === id; }); }

  var ORDERS = {
    press: function (d, o) { d.what.press(o.key, o.part, o.item); },
    fill: function (d, o) { d.what.fill(o.key, o.value === undefined ? null : o.value, !!o.moving, o.item); },
    more: function (d, o) { if (d.what.more) { d.what.more(o.key); } },
    close: function (d) { window.MatUi.dialog.close(d.el, 'cancel'); },
  };

  host.on('dialog', function (data) {
    var o = JSON.parse(data);
    // whatever happens the window hears that its order was dealt with
    try {
      if (menu && menu.id === o.id) {
        var items = menu.items;
        closeMenu();
        if (o.do === 'choose') { D.native.choose(items, o.at); }
      } else {
        var d = find(o.id);
        if (d && ORDERS[o.do]) { d.problem = null; ORDERS[o.do](d, o); }
      }
    } finally { done = o.n; tell(); }
  });

  // ================================================================================================ what others open

  /** The questions of MatUi, as dialogs of the editor. */
  var MatUi = window.MatUi;
  MatUi.confirm = function (message, options) {
    var o = options || {};
    return D.dialog.show({
      title: o.title || say('Sicher?'), icon: o.danger ? 'alert' : 'help-circle', size: 'sm',
      body: function (body) { body.appendChild(D.el('p', { text: message })); },
      buttons: [{ label: o.ok || say('OK'), kind: o.danger ? 'danger' : 'primary', value: 'ok' }, { label: o.cancel || say('Abbrechen'), kind: 'secondary', value: 'cancel' }],
    }).then(function (v) { return v === 'ok'; });
  };

  /** Asks for a line of text; null when nobody gives one. */
  MatUi.prompt = function (message, options) {
    var o = options || {};
    var input = D.el('input', { type: 'text', class: 'mat-input', value: o.value || '', placeholder: o.placeholder || null });
    D.ui.tell(input, { kind: 'text', title: message, label: message, placeholder: o.placeholder || '', value: function () { return input.value; }, fill: function (v) { input.value = v || ''; } });
    return D.dialog.show({
      title: o.title || message, icon: 'edit', size: 'sm',
      body: function (body) { body.appendChild(input); },
      buttons: [{ label: o.ok || say('OK'), kind: 'primary', value: 'ok' }, { label: o.cancel || say('Abbrechen'), kind: 'secondary', value: 'cancel' }],
    }).then(function (v) { return v === 'ok' ? input.value : null; });
  };

  /** Why something could not be done stands in the dialog itself: it may lie above the message of the page. */
  function hear(message, tone) {
    var top = open[open.length - 1];
    if (top && (tone === 'danger' || tone === 'warning')) { top.problem = String(message); tell(); }
  }
  var toast = MatUi.toast;
  MatUi.toast = function (message, options) { hear(message, options && options.tone); return toast.apply(MatUi, arguments); };
  // the editor does not say twice what still stands there
  var said = D.toast;
  D.toast = function (message, tone) { hear(message, tone); said(message, tone); };

  /** The whole sheet of a template. */
  D.native.pictures.sheet = function (id) {
    return D.native.queued(function () {
      return D.templates.sample(Number(id)).then(function (doc) {
        return window.DtEngine.rasterize(doc, window.DtEngine.sampleValues(doc), { maxWidth: 480 * D.native.SCALE, dpi: 300, assetUrl: D.app.assetUrl, fonts: D.app.fonts, icon: D.icons.body, idPrefix: 'dp' + id });
      }).then(function (blob) { return { blob: blob, mask: false }; });
    });
  };

  /** size:address: a picture of the library or of a catalogue. One the provider shows itself is asked for as in a browser: without saying who asks. */
  D.native.pictures.thumb = function (rest) {
    var at = rest.indexOf(':');
    var address = rest.slice(at + 1);
    return D.native.queued(function () {
      var isOutside = /^https?:/i.test(address);
      // a drawing without a size of its own has none here either
      return D.native.loaded(address, function (img) { if (isOutside) { img.referrerPolicy = 'no-referrer'; img.crossOrigin = 'anonymous'; } }).then(function (img) { return D.native.boxed(img, img.naturalWidth || 100, img.naturalHeight || 100, Number(rest.slice(0, at))); }).then(function (blob) { return { blob: blob, mask: false }; });
    });
  };

  /** id|address|text: a line in the letters of a font that is not here yet (dt-fonts-more.js). */
  D.native.pictures.sample = function (rest) {
    return D.native.queued(function () {
      var at = rest.split('|');
      return window.DtFontsMore.letters(at[0], decodeURIComponent(at[1])).then(function (family) {
        var text = at.slice(2).join('|');
        var css = '22px "' + family + '", sans-serif';
        var probe = document.createElement('canvas').getContext('2d');
        probe.font = css;
        var c = D.native.canvasOf(Math.min(640, Math.ceil(probe.measureText(text).width) + 8), 36);
        var g = c.getContext('2d');
        g.scale(D.native.SCALE, D.native.SCALE);
        g.font = css;
        g.textBaseline = 'middle';
        g.fillText(text, 2, 18);
        return D.native.blobOf(c).then(function (blob) { return { blob: blob, mask: true }; });
      });
    });
  };

  var watch = new MutationObserver(tell);
  tell();
})();
