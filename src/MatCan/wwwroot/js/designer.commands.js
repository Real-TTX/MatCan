/* MatCan editor, part 6: the commands people trigger from several places (toolbar, context menu, keyboard, panels) live here once (D.cmd.*), and the entries of the
   context menu (D.contextItems for a node, D.pageMenuItems for the empty page, D.pageThumbItems for a thumbnail of the page strip). A command reads the selection from the app,
   checks what it needs and says why when it cannot run (toast). Shortcut texts are for display; the keys themselves are handled in designer.shortcuts.js. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var M = D.modKey;
  var cmd = D.cmd = {};

  function app() { return D.app; }

  function selectedEditable() { return app().selected().filter(function (e) { return !e.locked; }); }

  // ---------------------------------------------------------------------------------------- clipboard
  cmd.copy = function () {
    var a = app();
    var json = a.copySelection();
    if (!json) { return false; }
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(json).catch(function () { /* the internal copy is enough */ }); }
    return true;
  };

  cmd.cut = function () {
    if (!app().editable() || !app().sel.length) { return; }
    if (cmd.copy()) { app().deleteSelection(); }
  };

  /** Paste for the menu and the toolbar: images of the system clipboard are uploaded, text becomes a text element, our own copies come back as elements. */
  cmd.paste = function () {
    var a = app();
    if (!a.editable()) { return Promise.resolve(false); }
    var fallback = function () { return a.paste(''); };
    if (!navigator.clipboard || !navigator.clipboard.read) {
      if (navigator.clipboard && navigator.clipboard.readText) { return navigator.clipboard.readText().then(function (t) { return a.paste(t); }, fallback); }
      return Promise.resolve(fallback());
    }
    return navigator.clipboard.read().then(function (items) {
      var chain = Promise.resolve(false);
      var handled = false;
      items.forEach(function (item) {
        if (handled) { return; }
        var imageType = item.types.find(function (t) { return /^image\//.test(t); });
        if (imageType) {
          handled = true;
          chain = item.getType(imageType).then(function (blob) { return D.io.insertFiles([new File([blob], '', { type: blob.type })], null); }).then(function () { return true; });
          return;
        }
        if (item.types.indexOf('text/plain') >= 0) {
          handled = true;
          chain = item.getType('text/plain').then(function (b) { return b.text(); }).then(function (t) { return a.paste(t); });
        }
      });
      return handled ? chain : fallback();
    }, function () { return fallback(); });
  };

  cmd.duplicate = function () { app().duplicateSelection(); };
  cmd.remove = function () { app().deleteSelection(); };
  cmd.group = function () {
    var a = app();
    if (a.sel.length < 2) { D.toast(say('Wähle mindestens zwei Elemente aus, um sie zu gruppieren.'), 'warning'); return; }
    if (!a.canGroup()) { D.toast(say('Diese Elemente lassen sich nicht gruppieren (gesperrt oder aus verschiedenen Gruppen).'), 'warning'); return; }
    a.group();
  };
  cmd.ungroup = function () { if (app().canUngroup()) { app().ungroup(); } else { D.toast(say('In der Auswahl ist keine Gruppe.'), 'warning'); } };
  cmd.lock = function () { app().toggleLock(); };
  cmd.hide = function () { app().toggleHidden(); };
  cmd.order = function (mode) { app().order(mode); };
  cmd.align = function (mode) { app().align(mode, true); };

  /** Image: pick another medium for the selected image/frame (a strip: the first empty slot, or slot n). */
  cmd.replaceImage = function (slot) {
    var a = app();
    var e = a.single();
    if (!e || (e.type !== 'image' && (e.type !== 'imageStrip' || e.locked)) || !a.editable()) { return; }   // the lock holds the place of a picture, not the picture
    var id = e.id;
    if (!window.DtMedia) { D.toast(say('Der Bildbrowser ist nicht verfügbar.'), 'danger'); return; }
    // a motif, a flag or a seal is replaced by one of its kind: the browser opens there
    var kind = /^(deko|flag|icon)-/.exec((e.source && e.source.asset) || '');
    window.DtMedia.pick({ title: e.type === 'imageStrip' ? say('Bild für den Platz wählen') : say('Bild wählen'), tab: kind ? { deko: 'deko', flag: 'flags', icon: 'seals' }[kind[1]] : undefined }, function (key, asset) {
      if (!asset) { return; }
      a.addAssets([asset]);
      a.setSource(id, { asset: asset.key }, slot);
    });
  };

  cmd.canCrop = function () { return !!D.crop && typeof D.crop.start === 'function'; };
  cmd.crop = function () {
    var e = app().single();
    if (!e || e.type !== 'image' || !e.source) { return; }
    if (cmd.canCrop()) { D.crop.start(e.id); }
  };

  /** An image of the library becomes the background of the page (the element is removed). */
  cmd.setAsBackground = function () {
    var a = app();
    var e = a.single();
    if (!e || e.type !== 'image' || !e.source || !e.source.asset || !a.editable()) { return; }
    var key = e.source.asset;
    var id = e.id;
    a.edit(function (doc) {
      var bg = doc.pages[a.pageIndex].background;
      bg.asset = key;
      bg.fit = 'cover';
      var r = a.locate(id, false);
      if (r) { r.list.splice(r.index, 1); }
    }, { structure: true, reason: 'background' });
    a.select([]);
  };

  /** Page background picture through the media browser. */
  cmd.pickBackgroundImage = function () {
    var a = app();
    if (!a.editable() || !window.DtMedia) { return; }
    window.DtMedia.pick({ title: say('Hintergrundbild wählen') }, function (key, asset) {
      if (!asset) { return; }
      a.addAssets([asset]);
      a.setBackground({ asset: asset.key, fit: a.page().background.fit || 'cover' }, { merge: false });
    });
  };
  cmd.removeBackgroundImage = function () { app().setBackground({ asset: null }, { merge: false }); };

  cmd.addPage = function () { app().addPage(app().pageIndex); };
  cmd.duplicatePage = function (i) { app().duplicatePage(i); };
  cmd.deletePage = function (i) { app().deletePage(i); };

  /** Binds an image or a slot to a field (creating an image field when `key` is null: "Neues Bildfeld"). */
  cmd.bindField = function (id, key, slot) {
    var a = app();
    var field = key;
    if (!field) {
      field = a.freeKey(say('Bild'));
      var err = a.addField({ key: field, label: say('Bild {0}', field.replace(say('Bild'), '')), type: 'image', sample: '' });
      if (err) { D.toast(err, 'warning'); return; }
    }
    a.setSource(id, { field: field }, slot);
  };

  // ---------------------------------------------------------------------------------------- the menus

  function shortcut(keys) { return keys; }

  /** The entries of the context menu of a node (or of a selection). point = where it was opened: over a locked background the page is meant as often, so its menu is an entry there. */
  D.contextItems = function (node, point) {
    var a = app();
    var ro = !a.editable();
    var sel = a.selected();
    var locked = sel.length > 0 && sel.every(function (e) { return e.locked; });
    var anyUnlocked = selectedEditable().length > 0;
    var single = a.single();
    var dis = function (reason, cond) { return ro ? D.roText() : (cond ? reason : false); };
    var lock = { label: locked ? say('Entsperren') : say('Sperren'), icon: locked ? 'lock-open' : 'lock', run: cmd.lock, disabled: dis('', false) };
    var items = (locked ? [lock, { type: 'separator' }] : []).concat([
      { label: say('Kopieren'), icon: 'copy', shortcut: shortcut(M + '+C'), run: cmd.copy },
      { label: say('Ausschneiden'), icon: 'scissors', shortcut: shortcut(M + '+X'), run: cmd.cut, disabled: dis(say('Gesperrte Elemente lassen sich nicht ausschneiden.'), !anyUnlocked) },
      { label: say('Einfügen'), icon: 'clipboard-paste', shortcut: shortcut(M + '+V'), run: cmd.paste, disabled: dis('', false) },
      { label: say('Duplizieren'), icon: 'copy-plus', shortcut: shortcut(M + '+D'), run: cmd.duplicate, disabled: dis('', false) },
      { label: say('Löschen'), icon: 'trash', shortcut: say('Entf'), run: cmd.remove, danger: true, disabled: dis(say('Gesperrte Elemente lassen sich nicht löschen. Entsperre sie zuerst.'), !anyUnlocked) },
      { type: 'separator' },
      { label: say('Stil kopieren'), icon: 'paintbrush', shortcut: shortcut(M + '+Alt+C'), run: function () { a.copyStyle(); }, disabled: !single ? say('Wähle ein einzelnes Element aus.') : false },
      { label: say('Stil einfügen'), icon: 'paint-bucket', shortcut: shortcut(M + '+Alt+V'), run: function () { a.pasteStyle(); }, disabled: dis(a.styleClip ? say('Der kopierte Stil passt nicht zur Auswahl.') : say('Kopiere zuerst den Stil eines Elements.'), !a.canPasteStyle()) },
      { type: 'separator' },
      {
        label: say('Ebene'), icon: 'layers', disabled: dis('', false), submenu: [
          { label: say('Nach vorne'), icon: 'arrow-up', shortcut: shortcut(M + '+]'), run: function () { cmd.order('forward'); } },
          { label: say('Ganz nach vorne'), icon: 'bring-to-front', shortcut: shortcut(M + '+⇧+]'), run: function () { cmd.order('front'); } },
          { label: say('Nach hinten'), icon: 'arrow-down', shortcut: shortcut(M + '+['), run: function () { cmd.order('backward'); } },
          { label: say('Ganz nach hinten'), icon: 'send-to-back', shortcut: shortcut(M + '+⇧+['), run: function () { cmd.order('back'); } },
        ],
      },
      {
        label: say('An Seite ausrichten'), icon: 'align-center-vertical', disabled: dis(say('Gesperrte Elemente lassen sich nicht verschieben.'), !anyUnlocked), submenu: [
          { label: say('Links'), icon: 'align-start-vertical', run: function () { cmd.align('left'); } },
          { label: say('Zentriert'), icon: 'align-center-vertical', run: function () { cmd.align('centre'); } },
          { label: say('Rechts'), icon: 'align-end-vertical', run: function () { cmd.align('right'); } },
          { label: say('Oben'), icon: 'align-start-horizontal', run: function () { cmd.align('top'); } },
          { label: say('Mitte'), icon: 'align-center-horizontal', run: function () { cmd.align('middle'); } },
          { label: say('Unten'), icon: 'align-end-horizontal', run: function () { cmd.align('bottom'); } },
        ],
      },
      { label: say('Gruppieren'), icon: 'group', shortcut: shortcut(M + '+G'), run: cmd.group, hidden: a.canUngroup() && sel.length === 1, disabled: dis(say('Wähle mindestens zwei Elemente aus, die nicht gesperrt sind.'), !a.canGroup()) },
      { label: say('Gruppierung aufheben'), icon: 'ungroup', shortcut: shortcut(M + '+⇧+G'), run: cmd.ungroup, hidden: !a.canUngroup(), disabled: dis('', false) },
    ], locked ? [] : [lock], [
      { label: say('Ausblenden'), icon: 'eye-off', run: cmd.hide, disabled: dis('', false) },
    ]);
    if (point && node && D.canvas.isBackground(node)) { items.splice(2, 0, { label: say('Seite'), icon: 'file', submenu: D.pageMenuItems(point) }, { type: 'separator' }); }
    // comments are the one thing somebody who may only look can write
    if (D.comments && D.comments.canComment()) {
      items.push({ type: 'separator' }, { label: say('Kommentieren'), icon: 'message-square-plus', shortcut: 'K', run: function () { D.comments.compose(single ? { elementId: single.id } : {}); } });
    }
    if (single && !ro) {
      var extra = [];
      if (single.type === 'image') {
        extra.push({ label: single.source ? say('Bild ersetzen …') : say('Bild wählen …'), icon: 'replace', run: function () { cmd.replaceImage(); } });
        if (cmd.canCrop() && single.source) { extra.push({ label: say('Zuschneiden'), icon: 'crop', run: cmd.crop, disabled: single.locked ? say('Entsperre das Element zuerst.') : false }); }
      }
      if (single.type === 'image' || single.type === 'shape' || single.type === 'icon') {
        extra.push({ label: say('Spiegeln'), icon: 'arrow-left-right', disabled: single.locked ? say('Entsperre das Element zuerst.') : false, submenu: [
          { label: say('Horizontal'), icon: 'arrow-left-right', run: function () { a.flip('x'); } },
          { label: say('Vertikal'), icon: 'arrow-up-down', run: function () { a.flip('y'); } },
        ] });
      }
      if (single.type === 'image') {
        extra.push({ label: say('Als Hintergrund festlegen'), icon: 'image-down', run: cmd.setAsBackground, disabled: !single.source ? say('Der Rahmen hat noch kein Bild.') : (!single.source.asset ? say('Nur ein Bild aus den Uploads kann Hintergrund werden, kein Feld.') : (single.locked ? say('Entsperre das Element zuerst.') : false)) });
      }
      if (single.type === 'text' && D.aiSuggest) {
        extra.push({ label: say('Mit KI formulieren'), icon: 'sparkles', cls: 'dt-aibtn', run: D.aiSuggest, disabled: single.locked ? say('Entsperre das Element zuerst.') : false });
      }
      var fieldMenu = fieldBindingMenu(single);
      if (fieldMenu) { extra.push(fieldMenu); }
      if (extra.length) { items.push({ type: 'separator' }); extra.forEach(function (x) { items.push(x); }); }
    }
    return items;
  };

  /** "Feld zuweisen" (Zusatz): bind an image / a strip slot to a field of the design, or insert a placeholder into a text, a QR code or a barcode. */
  function fieldBindingMenu(e) {
    var a = app();
    if (e.type === 'image') {
      var imageFields = a.doc.fields.filter(function (f) { return f.type === 'image'; });
      var list = imageFields.map(function (f) { return { label: f.label && f.label !== f.key ? f.key + ' – ' + f.label : f.key, icon: 'braces', checked: !!(e.source && e.source.field && D.lower(e.source.field) === D.lower(f.key)), run: function () { cmd.bindField(e.id, f.key); } }; });
      if (list.length) { list.push({ type: 'separator' }); }
      list.push({ label: say('Neues Bildfeld …'), icon: 'plus', run: function () { cmd.bindField(e.id, null); } });
      return { label: say('Feld zuweisen (Zusatz)'), icon: 'braces', submenu: list, disabled: e.locked ? say('Entsperre das Element zuerst.') : false };
    }
    if (e.type === 'text' || e.type === 'qr' || e.type === 'barcode') {
      var textFields = a.doc.fields.filter(function (f) { return f.type !== 'image'; });
      var items = textFields.map(function (f) { return { label: f.label && f.label !== f.key ? f.key + ' – ' + f.label : f.key, icon: 'braces', run: function () { a.insertPlaceholder(f.key); } }; });
      if (items.length) { items.push({ type: 'separator' }); }
      items.push({ label: say('Neues Feld …'), icon: 'plus', run: function () { D.panels.open('data'); } });
      return { label: say('Feld einfügen (Zusatz)'), icon: 'braces', submenu: items, disabled: e.locked ? say('Entsperre das Element zuerst.') : false };
    }
    return null;
  }
  D.fieldBindingMenu = fieldBindingMenu;

  /** The menu of the empty page (right click on the page). */
  D.pageMenuItems = function (point) {
    var a = app();
    var ro = !a.editable();
    var hasBg = !!a.page().background.asset;
    var dis = function (reason, cond) { return ro ? D.roText() : (cond ? reason : false); };
    return [
      { label: say('Einfügen'), icon: 'clipboard-paste', shortcut: M + '+V', run: cmd.paste, disabled: dis('', false) },
      { label: say('Alles auswählen'), icon: 'mouse-pointer-2', shortcut: M + '+A', run: function () { a.selectAll(); }, disabled: a.elements().length ? false : say('Auf dieser Seite ist noch nichts.') },
      { type: 'separator' },
      { label: say('Hintergrundfarbe …'), icon: 'palette', run: function () { D.toolbar.openBackgroundColour(); }, disabled: dis('', false) },
      { label: say('Hintergrundbild …'), icon: 'image', run: cmd.pickBackgroundImage, disabled: dis('', false) },
      { label: say('Hintergrundbild entfernen'), icon: 'x', run: cmd.removeBackgroundImage, disabled: dis(say('Diese Seite hat kein Hintergrundbild.'), !hasBg) },
      { type: 'separator' },
      { label: say('Seite hinzufügen'), icon: 'file-plus', run: cmd.addPage, disabled: dis('', false) },
      { label: say('Seite duplizieren'), icon: 'copy-plus', run: function () { cmd.duplicatePage(); }, disabled: dis('', false) },
      { label: say('Seite löschen'), icon: 'trash', danger: true, run: function () { cmd.deletePage(); }, disabled: dis(say('Das Design braucht mindestens eine Seite.'), a.doc.pages.length < 2) },
    ].concat(D.comments && D.comments.canComment() ? [{ type: 'separator' }, { label: say('Kommentar hier schreiben'), icon: 'message-square-plus', shortcut: 'K', run: function () { D.comments.compose(point ? { point: point } : {}); } }] : []);
  };

  /** The menu of a thumbnail in the page strip. */
  D.pageThumbItems = function (index) {
    var a = app();
    var ro = !a.editable();
    var n = a.doc.pages.length;
    var dis = function (reason, cond) { return ro ? D.roText() : (cond ? reason : false); };
    return [
      { label: say('Seite duplizieren'), icon: 'copy-plus', run: function () { cmd.duplicatePage(index); }, disabled: dis('', false) },
      { label: say('Seite umbenennen …'), icon: 'pencil', run: function () { D.pages.renameDialog(index); }, disabled: dis('', false) },
      { label: say('Seite hinzufügen'), icon: 'file-plus', run: function () { a.addPage(index); }, disabled: dis('', false) },
      { type: 'separator' },
      { label: say('Nach links'), icon: 'arrow-left', run: function () { a.movePage(index, index - 1); }, disabled: dis(say('Die Seite ist schon die erste.'), index === 0) },
      { label: say('Nach rechts'), icon: 'arrow-right', run: function () { a.movePage(index, index + 1); }, disabled: dis(say('Die Seite ist schon die letzte.'), index === n - 1) },
      { type: 'separator' },
      { label: say('Seite löschen'), icon: 'trash', danger: true, run: function () { cmd.deletePage(index); }, disabled: dis(say('Das Design braucht mindestens eine Seite.'), n < 2) },
    ];
  };
})();
