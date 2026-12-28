/* MatCan editor, part 10d: the panel "Daten (Zusatz)" - the add-on of the editor that fills a design from data. Preview with a data list (the selector that used to be in the top
   bar) and a row stepper, the fields of the design (key, label, type, sample; insert {{Feld}} into the text; pictures as samples through the media browser), the display condition of the
   selected element, "Neue Liste" (a data list with the fields of this design as columns) and the link "Serienausgabe erstellen" (it takes the chosen list along). D.data holds the state of the preview: app.preview = { listId, list, rows, index }, kept per design in localStorage dt-preview-<id>. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var app;
  var lists = [];
  var listsLoaded = false;
  var fieldsState = { open: null, adding: false };

  function previewKey() { return 'dt-preview-' + app.id; }

  function savePreview() {
    try { localStorage.setItem(previewKey(), JSON.stringify({ listId: app.preview.listId, index: app.preview.index })); } catch (e) { /* ignore */ }
  }

  var data = D.data = {
    init: function (theApp) {
      app = theApp;
      app.on('preview', function () { var a = D.$('#dt-series'); if (a) { a.setAttribute('href', data.seriesHref()); } });
      return D.request('GET', '/api/datalists').then(function (res) {
        lists = res.ok && Array.isArray(res.data) ? res.data : [];
        listsLoaded = true;
        app.emit('datalists');
        var saved = null;
        try { saved = JSON.parse(localStorage.getItem(previewKey()) || 'null'); } catch (e) { saved = null; }
        if (saved && saved.listId && lists.some(function (l) { return l.id === saved.listId; })) { return data.choose(saved.listId, saved.index); }
        return undefined;
      }, function () { listsLoaded = true; /* offline: sample values only */ });
    },
    lists: function () { return lists; },
    /** The form of a new series: this design, and the list the preview shows. */
    seriesHref: function () { return '/Outputs/Create?designId=' + app.id + (app.preview.listId ? '&listId=' + app.preview.listId : ''); },
    rowCount: function () { return app.preview.rows.length; },
    setRow: function (index) {
      var n = app.preview.rows.length;
      if (!n) { return; }
      app.preview.index = (index + n) % n;
      savePreview();
      app.emit('preview');
    },
    /** Shows the rows of a data list in the preview (null: the sample values of the fields). */
    choose: function (listId, index) {
      if (!listId) {
        app.preview = { listId: null, list: null, rows: [], index: 0 };
        try { localStorage.removeItem(previewKey()); } catch (e) { /* ignore */ }
        app.emit('preview');
        return Promise.resolve();
      }
      return D.request('GET', '/api/datalists/' + listId + '/rows').then(function (res) {
        if (!res.ok) { D.toast(say('Die Datenliste konnte nicht geladen werden.'), 'danger'); return; }
        // images in the cells that the person may load only because they may view the list: the server hands out their addresses with the rows
        var learned = res.data.assets || {};
        Object.keys(learned).forEach(function (k) { if (!app.assetByKey(k)) { app.assetMap.set(D.lower(k), { key: k, name: k, url: learned[k] }); } });
        app.preview = { listId: listId, list: res.data, rows: res.data.rows || [], index: D.clamp(index || 0, 0, Math.max(0, (res.data.rows || []).length - 1)) };
        savePreview();
        app.emit('preview');
      }, function () { D.toast(say('Keine Verbindung: Die Datenliste konnte nicht geladen werden.'), 'warning'); });
    },
  };

  // ================================================================================================ fields

  /** What an input of this panel is, for the window of a program (designer.side.js). set(value, moving): what a change of it does; without it the value only stands there until a button takes it. */
  function tellField(input, title, set, more) {
    return D.ui.tell(input, Object.assign({
      kind: input.tagName === 'SELECT' ? 'list' : 'text', title: title, off: function () { return input.disabled; }, value: function () { return input.value; },
      options: input.tagName === 'SELECT' ? Array.prototype.map.call(input.options, function (o) { return { value: o.value, text: o.text }; }) : undefined,
      placeholder: input.placeholder || undefined, most: input.maxLength > 0 ? input.maxLength : undefined,
      fill: function (v, moving) {
        input.value = v === null || v === undefined ? '' : String(v);
        if (set) { set(moving); } else { input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input')); }
      },
    }, more));
  }

  function typeLabel(type) { var t = D.FIELD_TYPES.find(function (x) { return x[0] === type; }); return t ? t[1] : type; }

  function fieldKeyMessage(key, ownKey) {
    if (!D.KEY_PATTERN.test(key)) { return say('Der Schlüssel beginnt mit einem Buchstaben und hat nur Buchstaben, Ziffern und _ (höchstens 40 Zeichen).'); }
    var clash = D.fieldByKey(app.doc, key);
    if (clash && (!ownKey || D.lower(clash.key) !== D.lower(ownKey))) { return say('Ein Feld mit diesem Schlüssel gibt es schon.'); }
    return '';
  }

  function insertButton(key) {
    var b = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm dt-field__insert', 'data-keep-edit': '', title: '{{' + key + say('}} in den ausgewählten Text einfügen'), disabled: !app.editable() });
    b.appendChild(D.icon('text-cursor-input'));
    b.appendChild(D.el('span', { text: say('In Text einfügen') }));
    var keep = function (ev) { ev.preventDefault(); };
    b.addEventListener('pointerdown', keep);
    b.addEventListener('mousedown', keep);
    b.addEventListener('click', function () { app.insertPlaceholder(key); });
    return b;
  }

  /** The sample of a field: a text input, or for a picture field the thumbnail and the media browser. */
  function sampleControl(f) {
    var disabled = !app.editable();
    if (f.type === 'image') {
      var asset = f.sample ? app.assetByKey(f.sample) : null;
      var thumb = D.el('span', { class: 'dt-thumb dt-thumb--sm' });
      if (asset) { thumb.appendChild(D.el('img', { src: asset.url, alt: '' })); } else { thumb.appendChild(D.icon('image')); }
      var pick = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', disabled: disabled }, [D.icon('replace'), D.el('span', { text: f.sample ? say('Beispielbild ändern') : say('Beispielbild wählen') })]);
      pick.addEventListener('click', function () {
        window.DtMedia.pick({ title: say('Beispielbild für „{0}“', f.key), category: f.category || '' }, function (key, a) { if (a) { app.addAssets([a]); app.updateField(f.key, { sample: a.key }, null, true); } });
      });
      var clear = D.el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', title: say('Beispielbild entfernen'), 'aria-label': say('Beispielbild entfernen'), disabled: disabled || !f.sample }, D.icon('x'));
      clear.addEventListener('click', function () { app.updateField(f.key, { sample: '' }, null, true); });
      return D.ui.tell(D.el('div', { class: 'dt-field__sampleimg' }, [thumb, D.el('span', { class: 'dt-field__samplekey mat-mono', text: f.sample || say('kein Beispielbild') }), pick, clear]),
        { kind: 'picture', picture: function () { return asset ? 'asset:' + asset.key : null; }, text: f.sample || say('kein Beispielbild'), buttons: f.sample ? [pick, clear] : [pick] });
    }
    var multi = f.type === 'multiline';
    var input = multi
      ? D.el('textarea', { class: 'mat-input mat-input--sm dt-field__sample', rows: 2, maxlength: 2000 })
      : D.el('input', { type: 'text', class: 'mat-input mat-input--sm dt-field__sample', maxlength: 2000, autocomplete: 'off', spellcheck: 'false' });
    input.value = f.sample;
    input.disabled = disabled;
    input.setAttribute('aria-label', say('Beispielwert für {0}', f.key));
    input.placeholder = say('Beispielwert');
    input.addEventListener('input', function () { app.updateField(f.key, { sample: input.value }, 'sample:' + f.key, false); });
    input.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    return tellField(input, say('Beispielwert für {0}', f.key), null, { kind: multi ? 'lines' : 'text' });
  }

  function fieldForm(f, rebuild) {
    var disabled = !app.editable();
    var key = D.el('input', { type: 'text', class: 'mat-input mat-input--sm', value: f.key, maxlength: 40, autocomplete: 'off', spellcheck: 'false', disabled: disabled, 'aria-label': say('Schlüssel') });
    var message = D.ui.tell(D.ui.message(), { kind: 'none' });
    var label = D.el('input', { type: 'text', class: 'mat-input mat-input--sm', value: f.label, maxlength: 80, autocomplete: 'off', disabled: disabled, 'aria-label': say('Bezeichnung') });
    var type = D.el('select', { class: 'mat-select mat-select--sm', disabled: disabled, 'aria-label': say('Art') }, D.FIELD_TYPES.map(function (t) { return D.el('option', { value: t[0], text: t[1] }); }));
    type.value = f.type;
    var decimals = D.el('input', { type: 'number', class: 'mat-input mat-input--sm', min: 0, max: 4, step: 1, value: f.decimals === null ? '' : String(f.decimals), disabled: disabled, 'aria-label': say('Nachkommastellen') });
    var category = D.el('select', { class: 'mat-select mat-select--sm', disabled: disabled, 'aria-label': say('Kategorie') }, [D.el('option', { value: '', text: say('Alle Kategorien') })].concat(D.CATEGORIES.map(function (c) { return D.el('option', { value: c, text: say(c) }); })));
    category.value = f.category || '';
    var decRow = D.ui.field(say('Nachkommastellen'), decimals);
    decRow.hidden = !(f.type === 'price' || f.type === 'number');
    var catRow = D.ui.field(say('Vorgeschlagene Kategorie im Bildbrowser'), category);
    catRow.hidden = f.type !== 'image';
    key.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    key.addEventListener('change', function () {
      var msg = fieldKeyMessage(key.value.trim(), f.key);
      message.hidden = !msg;
      message.textContent = msg;
      if (msg) { return; }
      var previous = fieldsState.open;
      fieldsState.open = key.value.trim();
      var err = app.updateField(f.key, { key: key.value.trim() });
      if (err) { fieldsState.open = previous; message.textContent = err; message.hidden = false; }
    });
    label.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    label.addEventListener('input', function () { app.updateField(f.key, { label: label.value.slice(0, 80) || f.key }, 'label:' + f.key, false); });
    type.addEventListener('change', function () { app.updateField(f.key, { type: type.value }); });
    decimals.addEventListener('input', function () { var v = decimals.value === '' ? null : D.clamp(Math.round(Number(decimals.value)), 0, 4); app.updateField(f.key, { decimals: v }, 'decimals:' + f.key, false); });
    category.addEventListener('change', function () { app.updateField(f.key, { category: category.value || null }, null, false); });
    tellField(key, say('Schlüssel'), function (moving) { if (!moving) { key.dispatchEvent(new Event('change')); } });
    tellField(label, say('Bezeichnung'));
    tellField(type, say('Art'));
    tellField(decimals, say('Nachkommastellen'), null, { kind: 'list', options: [''].concat([0, 1, 2, 3, 4]).map(function (n) { return { value: String(n), text: n === '' ? say('Automatisch') : String(n) }; }) });
    tellField(category, say('Kategorie'));
    var remove = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm dt-actions__danger', disabled: disabled }, [D.icon('trash'), D.el('span', { text: say('Feld löschen') })]);
    remove.addEventListener('click', function () {
      var used = window.DtEngine.fieldsUsed(app.doc).find(function (u) { return D.lower(u.key) === D.lower(f.key); });
      var uses = used ? used.uses.length : 0;
      var run = function () { fieldsState.open = null; app.deleteField(f.key); };
      if (!uses) { run(); return; }
      window.MatUi.confirm(say('Das Feld „{0}“ wird an {1} Stelle{2} verwendet. Die Platzhalter bleiben stehen, bis du sie änderst.', f.key, uses, uses === 1 ? '' : 'n'), { ok: say('Löschen'), danger: true, title: say('Feld löschen') }).then(function (ok) { if (ok) { run(); } });
    });
    var done = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', text: say('Schließen') });
    done.addEventListener('click', function () { fieldsState.open = null; rebuild(); });
    return D.el('div', { class: 'dt-fieldform' }, [
      D.ui.field(say('Schlüssel (so steht er im Platzhalter)'), key), message,
      D.ui.field(say('Bezeichnung'), label), D.ui.field(say('Art'), type), decRow, catRow,
      D.ui.tell(D.el('div', { class: 'dt-fieldform__buttons' }, [done, D.el('span', { class: 'dt-fieldform__space' }), remove]), { kind: 'none' }),
    ]);
  }

  function newFieldForm(rebuild) {
    var key = D.el('input', { type: 'text', class: 'mat-input mat-input--sm', value: app.freeKey(say('Feld')), maxlength: 40, autocomplete: 'off', spellcheck: 'false', 'aria-label': say('Schlüssel') });
    var label = D.el('input', { type: 'text', class: 'mat-input mat-input--sm', maxlength: 80, autocomplete: 'off', placeholder: say('wie der Schlüssel'), 'aria-label': say('Bezeichnung') });
    var type = D.el('select', { class: 'mat-select mat-select--sm', 'aria-label': say('Art') }, D.FIELD_TYPES.map(function (t) { return D.el('option', { value: t[0], text: t[1] }); }));
    var sample = D.el('input', { type: 'text', class: 'mat-input mat-input--sm', maxlength: 2000, autocomplete: 'off', placeholder: say('Beispielwert'), 'aria-label': say('Beispielwert') });
    var message = D.ui.tell(D.ui.message(), { kind: 'none' });
    tellField(key, say('Schlüssel'));
    tellField(label, say('Bezeichnung'));
    tellField(type, say('Art'));
    tellField(sample, say('Beispielwert'));
    var add = D.el('button', { type: 'button', class: 'mat-btn mat-btn--primary mat-btn--sm', text: say('Feld anlegen') });
    var cancel = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', text: say('Abbrechen') });
    var submit = function () {
      var k = key.value.trim();
      var msg = fieldKeyMessage(k, null);
      if (msg) { message.textContent = msg; message.hidden = false; key.focus(); return; }
      var err = app.addField({ key: k, label: label.value.trim() || k, type: type.value, sample: sample.value });
      if (err) { message.textContent = err; message.hidden = false; return; }
      fieldsState.adding = false;
      fieldsState.open = null;
      rebuild();
    };
    add.addEventListener('click', submit);
    cancel.addEventListener('click', function () { fieldsState.adding = false; rebuild(); });
    [key, label, sample].forEach(function (i) { i.addEventListener('keydown', function (ev) { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); submit(); } }); });
    return D.el('form', { class: 'dt-fieldform dt-fieldform--new', novalidate: true, 'aria-label': say('Neues Feld') }, [
      D.ui.field(say('Schlüssel'), key), message, D.ui.field(say('Bezeichnung'), label), D.ui.field(say('Art'), type), D.ui.field(say('Beispielwert'), sample),
      D.ui.tell(D.el('div', { class: 'dt-fieldform__buttons' }, [add, cancel]), { kind: 'none' }),
    ]);
  }

  function createFieldFor(entry) {
    var isImage = entry.uses.some(function (u) { return u.kind === 'image' || u.kind === 'strip'; });
    var err = app.addField({ key: entry.key, label: entry.key, type: isImage ? 'image' : 'text', sample: isImage ? '' : say('Beispieltext') });
    if (err) { D.toast(err, 'warning'); }
  }

  /** "Neue Liste": the server makes a list for the design as it is SAVED, so the last change goes first; then its rows open. The preview shows the new list when the person comes back. */
  function newList(button) {
    if (!app.doc.fields.length) {
      fieldsState.adding = true;
      D.toast(say('Lege zuerst ein Feld an: Jedes Feld wird eine Spalte der Liste.'), 'info');
      return false;
    }
    button.disabled = true;
    var failed = function (text) { button.disabled = false; if (text) { D.toast(text, 'danger'); } };
    D.save.flush().then(function (ok) {
      if (!ok) { failed(say('Das Design ist noch nicht gespeichert. Versuche es gleich noch einmal.')); return undefined; }
      return D.request('POST', '/api/designs/' + app.id + '/new-datalist', {}).then(function (res) {
        if (!res.ok || !res.data) { failed((res.data && res.data.error) || say('Die Liste konnte nicht angelegt werden.')); return; }
        app.preview = { listId: res.data.id, list: null, rows: [], index: 0 };
        savePreview();
        D.save.leaveTo(res.data.url);
      });
    }).catch(function () { failed(say('Keine Verbindung: Die Liste konnte nicht angelegt werden.')); });
    return true;
  }

  // ================================================================================================ the panel

  D.panels.register({
    id: 'data', title: say('Daten (Zusatz)'), label: say('Daten (Zusatz)'), icon: 'database', order: 70,
    badge: function () { var a = app || D.app; return a && a.doc ? window.DtEngine.fieldsUsed(a.doc).filter(function (u) { return !u.defined; }).length : 0; },
    build: function (host, api) {
      app = api.app;
      var disabled = !app.editable();
      host.appendChild(D.el('div', { class: 'dt-pbar dt-pbar--stack' }, [
        D.el('p', { class: 'dt-pintro', text: say('Zusatz: Mit Feldern und einer Datenliste füllst du dasselbe Design für viele Etiketten, Schilder oder Karten.') }),
      ]));

      // ---- preview with a data list
      var select = D.el('select', { class: 'mat-select', 'aria-label': say('Daten für die Vorschau') }, [D.el('option', { value: '', text: say('Beispielwerte') })]);
      lists.forEach(function (l) { select.appendChild(D.el('option', { value: String(l.id), text: say('{0} ({1} Zeilen)', l.name, l.rowCount) })); });
      select.value = app.preview.listId ? String(app.preview.listId) : '';
      select.addEventListener('change', function () { data.choose(select.value ? Number(select.value) : null, 0); });
      var info = D.el('span', { class: 'dt-rowinfo', 'aria-live': 'polite' });
      var prev = D.ui.iconButton('chevron-left', say('Vorherige Zeile'), function () { data.setRow(app.preview.index - 1); });
      var next = D.ui.iconButton('chevron-right', say('Nächste Zeile'), function () { data.setRow(app.preview.index + 1); });
      var stepper = D.ui.tell(D.el('div', { class: 'dt-rowctl' }, [prev, info, next]), {
        kind: 'step', text: function () { return info.textContent; }, back: function () { return { title: prev.title, off: prev.disabled }; }, on: function () { return { title: next.title, off: next.disabled }; },
        press: function (part) { (part === 'back' ? prev : next).click(); },
      });
      var syncRows = function () {
        var p = app.preview;
        stepper.hidden = !p.list;
        info.textContent = p.rows.length ? say('Zeile {0} von {1}', p.index + 1, p.rows.length) : say('keine Zeilen');
        prev.disabled = p.rows.length < 2;
        next.disabled = p.rows.length < 2;
        if (document.activeElement !== select) { select.value = p.listId ? String(p.listId) : ''; }
        rowsLink.hidden = !p.listId;
        hint.hidden = !!p.listId;
        if (p.listId) { rowsLink.setAttribute('href', '/DataLists/Edit/' + p.listId + '?tab=rows&design=' + app.id); }
        output.setAttribute('href', data.seriesHref());
      };
      var hint = D.el('p', { class: 'dt-hint', text: lists.length || !listsLoaded ? say('Wähle eine Datenliste: Die Seite zeigt dann die Werte ihrer Zeilen.') : say('Lege eine Liste an: Jedes Feld dieses Designs wird eine Spalte.') });
      var create = D.ui.textButton('plus', say('Neue Liste'), function () { if (!newList(create)) { drawFields(); var k = D.$('.dt-fieldform--new input', fieldsHost); if (k) { k.focus(); k.select(); } } }, { cls: 'dt-data__newlist', title: say('Datenliste mit den Feldern dieses Designs als Spalten') });
      var rowsLink = D.el('a', { class: 'mat-btn mat-btn--secondary mat-btn--sm dt-data__rows', href: '#', 'data-leave': '', hidden: true }, [D.icon('pencil'), D.el('span', { text: say('Zeilen bearbeiten') })]);
      var output = D.el('a', { class: 'mat-btn mat-btn--secondary dt-data__output', href: '#', 'data-leave': '' }, [D.icon('printer'), D.el('span', { text: say('Serienausgabe erstellen') })]);
      syncRows();
      api.on('preview', syncRows);
      host.appendChild(D.ui.section(say('Vorschau mit Daten'), [
        D.ui.field(null, select), stepper,
        D.el('div', { class: 'dt-data__lists' }, [create, rowsLink]),
        hint,
      ]));

      // ---- the link into the batch output
      host.appendChild(D.el('div', { class: 'dt-pbar' }, output));

      // ---- the selected element: display condition
      var sel = app.single();
      if (sel && !sel.locked && app.editable() && app.doc.fields.length) {
        var options = [['', say('Immer anzeigen')]].concat(app.doc.fields.map(function (f) { return [f.key, say('Nur wenn „{0}“ gefüllt ist', f.label || f.key)]; }));
        var cond = D.ui.select({ label: say('Anzeigebedingung'), value: sel.showIf || '', items: options, onChange: function (v) { app.setProps([sel.id], { showIf: v || null }, { merge: false }); } });
        host.appendChild(D.ui.section(say('Auswahl: {0}', D.elementTitle(sel)), [D.ui.field(say('Anzeigebedingung'), cond.el), D.el('p', { class: 'dt-hint', text: say('So verschwindet eine Zeile samt Beschriftung, wenn ihr Wert leer ist.') })]));
      }

      // ---- fields
      var fieldsHost = D.el('div', { class: 'dt-fields-host' });
      host.appendChild(fieldsHost);
      // how often each is used: that also changes while somebody writes a text
      var usesNow = function () { return window.DtEngine.fieldsUsed(app.doc).map(function (u) { return u.key + ' ' + u.uses.length; }).join('|'); };
      var usesDrawn = '';
      var drawFields = function () {
        usesDrawn = usesNow();
        D.empty(fieldsHost);
        var focusLabel = document.activeElement && fieldsHost.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
        var head = D.el('div', { class: 'dt-pbar dt-pbar--row' }, [D.el('h3', { class: 'dt-psec__title', text: say('Felder') })]);
        var addBtn = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', disabled: disabled }, [D.icon('plus'), D.el('span', { text: say('Neues Feld') })]);
        addBtn.addEventListener('click', function () { fieldsState.adding = true; fieldsState.open = null; drawFields(); var k = D.$('.dt-fieldform--new input', fieldsHost); if (k) { k.focus(); k.select(); } });
        head.appendChild(addBtn);
        fieldsHost.appendChild(head);
        fieldsHost.appendChild(D.el('p', { class: 'dt-pnote', text: say('Eine Datenliste füllt die Felder. Setze {{Schlüssel}} in einen Text oder binde ein Bild an ein Feld.') }));
        var used = window.DtEngine.fieldsUsed(app.doc);
        var missing = used.filter(function (u) { return !u.defined; });
        if (missing.length) {
          var box = D.el('div', { class: 'mat-alert mat-alert--warning dt-fieldwarn', role: 'status' }, [D.icon('alert'), D.el('div', { class: 'mat-alert__body' }, [D.el('strong', { text: say('Platzhalter ohne Feld') })])]);
          var ul0 = D.el('ul', { class: 'dt-plain' });
          missing.forEach(function (m) {
            var btn = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', disabled: disabled, text: say('Feld anlegen') });
            btn.addEventListener('click', function () { createFieldFor(m); });
            ul0.appendChild(D.el('li', null, [D.el('code', { class: 'mat-mono', text: '{{' + m.key + '}}' }), btn]));
          });
          box.querySelector('.mat-alert__body').appendChild(ul0);
          fieldsHost.appendChild(box);
        }
        var assetWarnings = (app.warnings || []).filter(function (w) { return w.kind === 'asset'; });
        if (assetWarnings.length) {
          var abox = D.el('div', { class: 'mat-alert mat-alert--warning dt-fieldwarn', role: 'status' }, [D.icon('alert'), D.el('div', { class: 'mat-alert__body' }, [D.el('strong', { text: say('Unbekannte Bilder') })])]);
          var alist = D.el('ul', { class: 'dt-plain dt-plain--text' });
          assetWarnings.slice(0, 12).forEach(function (w) { alist.appendChild(D.el('li', { text: w.text })); });
          abox.querySelector('.mat-alert__body').appendChild(alist);
          fieldsHost.appendChild(abox);
        }
        if (fieldsState.adding) { fieldsHost.appendChild(newFieldForm(drawFields)); }
        if (!app.doc.fields.length && !fieldsState.adding) {
          fieldsHost.appendChild(D.el('p', { class: 'dt-empty', text: say('Dieses Design hat noch keine Felder. Lege eines an oder füge einen Platzhalter-Text ein.') }));
          var ph = D.el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', disabled: disabled }, [D.icon('braces'), D.el('span', { text: say('Platzhalter-Text einfügen') })]);
          ph.addEventListener('click', function () { app.addElement('placeholder'); });
          fieldsHost.appendChild(D.el('div', { class: 'dt-pbar' }, ph));
        }
        var usedByKey = new Map(used.map(function (u) { return [D.lower(u.key), u]; }));
        var ul = D.el('ul', { class: 'dt-fields', role: 'list' });
        app.doc.fields.forEach(function (f) {
          var open = fieldsState.open && D.lower(fieldsState.open) === D.lower(f.key);
          var useCount = (usedByKey.get(D.lower(f.key)) || { uses: [] }).uses.length;
          var edit = D.el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', title: say('Feld bearbeiten'), 'aria-label': say('Feld {0} bearbeiten', f.key), 'aria-expanded': String(!!open) }, D.icon('sliders-horizontal'));
          edit.addEventListener('click', function () { fieldsState.open = open ? null : f.key; fieldsState.adding = false; drawFields(); });
          var sample = sampleControl(f);
          var into = f.type === 'image' ? null : D.el('div', { class: 'dt-field__actions' }, insertButton(f.key));
          var form = open ? fieldForm(f, drawFields) : null;
          var li = D.el('li', { class: 'dt-field' + (open ? ' is-open' : ''), 'data-key': f.key }, [
            D.el('div', { class: 'dt-field__head' }, [
              D.el('span', { class: 'dt-field__key mat-mono', text: f.key }),
              D.el('span', { class: 'mat-pill dt-field__type', text: typeLabel(f.type) }),
              D.el('span', { class: 'dt-field__uses', text: useCount ? useCount + '×' : say('unbenutzt'), title: useCount ? say('Wird an {0} Stelle(n) benutzt', useCount) : say('Dieses Feld wird noch nirgends benutzt') }),
              edit,
            ]),
            f.label && f.label !== f.key ? D.el('div', { class: 'dt-field__label', text: f.label }) : null,
            sample, into, form,
          ]);
          D.ui.tell(li, {
            kind: 'card', key: 'field:' + f.key, title: f.key, tag: typeLabel(f.type), detail: useCount ? useCount + '×' : say('unbenutzt'), label: f.label && f.label !== f.key ? f.label : null, open: !!open,
            action: edit.getAttribute('aria-label'), icon: 'sliders-horizontal', press: function () { edit.click(); }, inside: [sample, into, form],
          });
          ul.appendChild(li);
        });
        fieldsHost.appendChild(ul);
        if (focusLabel) { var back = D.$('[aria-label="' + focusLabel.replace(/"/g, '') + '"]', fieldsHost); if (back && back.focus) { back.focus(); } }
      };
      drawFields();
      api.on('doc', function (ev) { if (ev.structure || ev.reason === 'load' || ev.reason === 'history') { if (!fieldsHost.contains(document.activeElement) || ev.reason === 'field') { drawFields(); } } });
      var usesChanged = D.debounce(function () { if (fieldsHost.isConnected && app.doc && usesDrawn !== usesNow() && !fieldsHost.contains(document.activeElement)) { drawFields(); } }, 400);
      api.on('doc', usesChanged);
      api.on('page', drawFields);
      api.on('warnings', function () { if (!fieldsHost.contains(document.activeElement)) { drawFields(); } });
      api.on('assets', drawFields);
      api.on('selection', function () { api.rebuild(); });
      api.on('datalists', function () { api.rebuild(); });
      api.on('readonly', function () { api.rebuild(); });
    },
  });
})();
