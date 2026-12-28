/* MatCan editor: the foot in the window of a program (docs/HOST.md, "The foot"). The program draws the strip of pages, the zoom and the snapping; what they do is still in designer.pages.js. This file says
   what stands there, and does what the window orders. A picture of a page is made when the window asks for it; its name has a number that grows when the page looks different.
   In a browser there is no DtHost and nothing happens here. D.foot = { tell(), describe() }. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var host = window.DtHost;
  if (!D || !D.app || !D.native || (host.native || []).indexOf('foot') < 0) { return; }

  var app = D.app;
  var root = document.getElementById('dt-ds');
  var done = 0;            // the last order that was carried out
  var made = 0;            // menus are counted, so that an order for one that has gone does nothing
  var menu = null;         // the menu the window shows: { id, page, items }
  var HEIGHT = 56;         // of the picture of a page, and the most of its width
  var WIDTH = 160;

  function titleOf(id) { var el = document.getElementById(id); return el ? el.title || el.getAttribute('aria-label') : ''; }

  function describe() {
    var editable = app.editable();
    var pages = app.doc.pages;
    var range = document.getElementById('dt-zoom');
    return {
      n: done, off: !!D.$('dialog[open]'),
      ratio: D.round(app.doc.width / app.doc.height, 4), current: app.page().id, count: (app.pageIndex + 1) + ' / ' + pages.length, moves: editable && pages.length > 1,
      pages: pages.map(function (p, i) {
        return { id: p.id, label: p.name ? (i + 1) + ' · ' + p.name : String(i + 1), title: say('Seite {0}{1}', i + 1, p.name ? ': ' + p.name : ''), picture: 'page:' + p.id + ':' + D.pages.versionOf(p.id) };
      }),
      add: editable ? { title: say('Seite hinzufügen'), off: pages.length >= D.MAX_PAGES } : null,
      folded: root.classList.contains('is-pages-folded'),
      zoom: { value: Math.round(app.zoom * 100), min: Number(range.min), max: Number(range.max), fits: !!app.fitMode }, snaps: !!app.snapping,
      // what the buttons are called
      words: { fold: titleOf('dt-pages-toggle'), more: say('Seite: mehr'), smaller: titleOf('dt-zoom-out'), larger: titleOf('dt-zoom-in'), zoom: say('Zoomstufe'), choose: titleOf('dt-zoom-percent'), fit: titleOf('dt-zoom-fit'), snap: titleOf('dt-snap') },
      menu: menu ? { id: menu.id, page: menu.page, items: D.native.entries(menu.items) } : null,
    };
  }

  var isAsked = false;
  /** Many things change at once: one description for all of them. */
  function tell() {
    if (isAsked) { return; }
    isAsked = true;
    Promise.resolve().then(function () { isAsked = false; if (app.doc) { host.send('foot', describe()); } });
  }

  // ================================================================================================ what the window orders

  function indexOf(id) { return app.doc.pages.findIndex(function (p) { return p.id === id; }); }

  var ORDERS = {
    page: function (o) { var i = indexOf(o.id); if (i >= 0) { app.setPage(i); } },
    /** The page gets this place, counted without itself. */
    move: function (o) { var i = indexOf(o.id); if (i >= 0 && app.editable() && o.to !== i) { app.movePage(i, D.clamp(o.to, 0, app.doc.pages.length - 1)); } },
    add: function () { if (app.editable() && app.doc.pages.length < D.MAX_PAGES) { app.addPage(app.doc.pages.length - 1); } },
    /** The menu of a page, or without one that of the zoom. */
    menu: function (o) {
      var i = o.id ? indexOf(o.id) : -1;
      if (o.id && i < 0) { return; }
      menu = { id: 'f' + (++made), page: o.id || null, items: D.native.shown(o.id ? D.pageThumbItems(i) : D.pages.zoomItems()) };
    },
    choose: function (o) {
      if (!menu || menu.id !== o.id) { return; }
      var items = menu.items;
      menu = null;
      D.native.choose(items, o.at);
    },
    /** The window has closed the menu. */
    close: function (o) { if (menu && menu.id === o.id) { menu = null; } },
    zoom: function (o) { D.canvas.setZoom(o.value / 100, false); },
    step: function (o) { D.canvas.stepZoom(o.by < 0 ? -1 : 1); },
    fit: function () { D.canvas.fit(); },
    snap: function () { document.getElementById('dt-snap').click(); },
    fold: function () { document.getElementById('dt-pages-toggle').click(); },
  };

  host.on('foot', function (data) {
    var o = JSON.parse(data);
    // whatever happens the window hears that its order was dealt with
    try { if (app.doc && ORDERS[o.do]) { ORDERS[o.do](o); } } finally { done = o.n; tell(); }
  });

  /** id:version */
  D.native.pictures.page = function (rest) {
    return D.native.queued(function () {
      var index = indexOf(rest.slice(0, rest.lastIndexOf(':')));
      if (index < 0) { return Promise.resolve(null); }
      var width = Math.min(WIDTH, HEIGHT * app.doc.width / app.doc.height);
      return window.DtEngine.rasterize(app.doc, window.DtEngine.sampleValues(app.doc), { page: index, preview: 'page', mode: 'output', maxWidth: Math.max(1, Math.round(width * D.native.SCALE)), dpi: 300, assetUrl: app.assetUrl, fonts: app.fonts, icon: D.icons.body, idPrefix: 'sp' + app.doc.pages[index].id });
    }).then(function (blob) { return { blob: blob, mask: false }; });
  };

  // ================================================================================================ when something may have changed

  D.foot = { tell: tell, describe: describe };
  root.classList.add('is-foot-away');   // designer.css: the foot of the page is hidden
  ['pages', 'page', 'readonly', 'zoom'].forEach(function (what) { app.on(what, tell); });
  // a question of the page is answered before anything else
  new MutationObserver(tell).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  if (app.doc) { D.pages.rebuild(); }
  tell();
})();
