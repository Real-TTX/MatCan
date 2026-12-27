/* MatCan editor, the last part: what the window of a program draws itself (docs/HOST.md). The program names those parts in DtHost.native; the page describes them and takes the orders.
   In a browser there is no DtHost and nothing happens here. This file has the head (menu Datei, undo and redo, name, saving, the buttons at the right); the row of options is in designer.options.js. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var host = window.DtHost;
  if (!D || !D.app || !host || (host.native || []).indexOf('head') < 0) { return; }

  var app = D.app;
  var byId = function (id) { return document.getElementById(id); };
  var root = byId('dt-ds');

  // ================================================================================================ the head

  /** The menu Datei; null is a line. The credits belong to the photos of a catalogue: without a server there is none. */
  function menu() {
    if (!app.doc) { return []; }
    return D.file.menuItems().filter(function (item) { return item.id !== 'credits' || D.credits; }).map(function (item) {
      return item.type === 'separator' ? null : { id: item.id, label: item.label, icon: item.icon || null, disabled: !!item.disabled, reason: typeof item.disabled === 'string' ? item.disabled : null };
    });
  }

  function head() {
    var people = byId('dt-people');
    var stack = people && !people.hidden ? D.$('button', people) : null;
    return {
      design: app.id, name: app.name || byId('dt-name').value, save: app.canEdit === false ? 'readonly' : app.saveState,
      canUndo: app.canUndo(), canRedo: app.canRedo(), file: menu(),
      offers: ['series', 'share', 'copy'].filter(function (id) { return D.share && byId('dt-' + id); }),
      people: stack ? stack.title : null, editors: Number(people && people.getAttribute('data-present')) || 0,
    };
  }

  var isAsked = false;
  /** Many things change at once: one description for all of them. No frame is waited for, a window nobody sees draws none. */
  function tell() {
    if (isAsked) { return; }
    isAsked = true;
    Promise.resolve().then(function () { isAsked = false; host.send('head', head()); });
  }

  ['state', 'readonly', 'history', 'doc', 'name'].forEach(function (what) { app.on(what, tell); });
  var watch = new MutationObserver(tell);
  watch.observe(root, { attributes: true, attributeFilter: ['class'] });   // "is-loading" goes when the design is there
  if (byId('dt-people')) { watch.observe(byId('dt-people'), { attributes: true, attributeFilter: ['hidden', 'data-count', 'data-present'] }); }
  tell();

  /** What was pressed in the head, by its id: "undo", "redo", "print", "download", "series", "share", "copy", "people" or an entry of the menu: "file:size". */
  host.on('press', function (what) {
    var entry = /^file:(.+)$/.exec(what);
    var item = entry ? D.file.menuItems().find(function (i) { return i.id === entry[1]; }) : null;
    var button = entry ? byId('dt-file') : what === 'people' ? D.$('#dt-people button') : byId('dt-' + what);
    if (!button || (entry && (!item || item.disabled))) { return; }
    // like a press in the page it puts the words of an open text field into the document first
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    if (item) { item.run(); } else { button.click(); }
  });

  host.on('rename', function (name) {
    var field = byId('dt-name');
    field.value = name;
    field.dispatchEvent(new Event('change'));
  });
})();
