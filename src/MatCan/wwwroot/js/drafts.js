/* MatCan: work that never reached the server. The editor keeps every change in localStorage (dt-draft-<id>, designer.save.js) until it is saved and offers it when the design is opened
   again. Who worked without a connection and closed the page has to find the way back there: a design that was only started from a format is in no list before its first save (Design.IsBlank).
   So the start page and Projekte name the designs with such a draft. A draft counts only while the server still has the revision it was made from: a page that is closed sends its last change
   by itself, and that save does not take the draft away. */
(function () {
  'use strict';

  var host = document.querySelector('[data-drafts]');
  var U = window.DtUi;
  if (!host || !U || navigator.onLine === false) { return; }

  function read() {
    var found = [];
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var match = /^dt-draft-(\d+)$/.exec(window.localStorage.key(i) || '');
        if (!match) { continue; }
        var draft = JSON.parse(window.localStorage.getItem(match[0]) || 'null');
        if (draft && draft.document) { found.push({ id: Number(match[1]), revision: draft.revision, time: draft.time || 0 }); }
      }
    } catch (e) { /* storage is off or a draft is damaged: the editor deals with it */ }
    return found.sort(function (a, b) { return b.time - a.time; }).slice(0, 5);
  }

  function draw(designs) {
    if (!designs.length) { return; }
    var links = U.el('div', { class: 'dt-drafts__links' });
    designs.forEach(function (d) {
      links.appendChild(U.el('a', { class: 'mat-btn mat-btn--secondary mat-btn--sm', href: '/Designs/' + d.id + '/Designer' }, U.el('span', { text: d.name })));
    });
    host.textContent = '';
    host.appendChild(U.icon('alert'));
    host.appendChild(U.el('div', { class: 'mat-alert__body' }, [U.el('div', { text: 'Ungespeicherte Änderungen auf diesem Gerät. Öffne das Design, um sie zu behalten.' }), links]));
    host.hidden = false;
  }

  function ask(drafts) {
    Promise.all(drafts.map(function (d) {
      return U.get('/api/designs/' + d.id).then(function (r) {
        return r.ok && r.data && r.data.canEdit !== false && r.data.revision === d.revision ? { id: d.id, name: r.data.name } : null;
      }, function () { return null; });
    })).then(function (designs) { draw(designs.filter(Boolean)); });
  }

  var drafts = read();
  if (!drafts.length) { return; }
  // the editor was left a moment ago: its last save may still be on the way
  window.setTimeout(function () { ask(drafts); }, Date.now() - drafts[0].time < 20000 ? 2500 : 0);
})();
