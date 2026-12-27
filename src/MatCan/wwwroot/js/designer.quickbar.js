/* MatCan editor, part 7b: the small bar at the selected element (#dt-quick): Gruppieren (several elements, with its word), Duplizieren, Löschen, Sperren and "⋯" = the context menu. These commands
   belong to the element, not to its look, so they stand next to it and not in the toolbar above the canvas. The bar stands above the frame, below it when there is no room, beside it when both
   are taken, and never on the element, on a handle, on the lock or on the rotate handle (whichever side that has: the drawn handles are asked, handlePlan of designer.canvas.js chose them). It is
   away while something is dragged, resized, typed or cropped, and for people who may only look. When the element fills the view there is no place at all: homeless() is true then, and "Mehr" of
   the toolbar offers the same commands (D.quickbar.commands()).
   It follows the event 'overlay' of the canvas (frame and handles were drawn anew) and the scrolling. API: D.quickbar = { init(app, viewport), commands(), homeless(), element() }. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var app;
  var viewport;
  var stage;
  var bar;
  var buttons = {};
  var roving;
  var state = 'off';      // 'shown' | 'off' (nothing to show, or something is going on) | 'homeless' (no place for it)
  var GAP = 8;            // between the frame and the bar
  var EDGE = 4;           // to the edge of the view

  // ================================================================================================ the commands

  function allLocked(els) { return els.length > 0 && els.every(function (e) { return e.locked; }); }

  /** What the bar offers for the selection now: { id, icon, label, title, run(anchor), word (shown beside the icon), always (for something locked too), menu (it opens the context menu) }. */
  function commands() {
    var els = app.selected();
    var locked = allLocked(els);
    var out = [];
    if (app.canUngroup() && els.length === 1) { out.push({ id: 'ungroup', icon: 'ungroup', label: say('Gruppierung aufheben'), title: say('Gruppierung aufheben ({0}+⇧+G)', D.modKey), word: true, run: function () { D.cmd.ungroup(); } }); }
    else if (app.canGroup()) { out.push({ id: 'group', icon: 'group', label: say('Gruppieren'), title: say('Gruppieren ({0}+G)', D.modKey), word: true, run: function () { D.cmd.group(); } }); }
    if (locked) { out.push({ id: 'lock', icon: 'lock-open', label: say('Entsperren'), title: say('Entsperren'), word: true, always: true, run: function () { app.toggleLock(app.sel); } }); }
    out.push({ id: 'duplicate', icon: 'copy-plus', label: say('Duplizieren'), title: say('Duplizieren ({0}+D)', D.modKey), always: true, run: function () { D.cmd.duplicate(); } });
    if (!locked) {
      out.push({ id: 'remove', icon: 'trash', label: say('Löschen'), title: say('Löschen (Entf)'), run: function () { D.cmd.remove(); } });
      out.push({ id: 'lock', icon: 'lock', label: say('Sperren'), title: say('Sperren'), run: function () { app.toggleLock(app.sel); } });
    }
    out.push({ id: 'menu', icon: 'ellipsis', label: say('Weitere Befehle'), title: say('Weitere Befehle'), always: true, menu: true, run: function (anchor) { D.menu.open(D.contextItems(app.element(app.sel[0])), { anchor: anchor }); } });
    return out;
  }

  /** The buttons are made once and stay (the focus of the keyboard stays with them); which ones are there, and their order, follow the selection. */
  function draw(list) {
    var ids = list.map(function (o) { return o.id + (o.word ? '+' : ''); }).join(',');
    if (bar.getAttribute('data-set') === ids) { return; }
    bar.setAttribute('data-set', ids);
    var focused = bar.contains(document.activeElement) ? document.activeElement.getAttribute('data-quick') : null;
    D.empty(bar);
    list.forEach(function (o) {
      var b = buttons[o.id] || (buttons[o.id] = D.el('button', { type: 'button', class: 'dt-quick__btn', 'data-quick': o.id }));
      D.empty(b);
      b.setAttribute('aria-label', o.label);
      b.setAttribute('title', o.title);
      if (o.menu) { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); }
      b.classList.toggle('has-word', !!o.word);
      b.appendChild(D.icon(o.icon));
      if (o.word) { b.appendChild(D.el('span', { text: o.label })); }
      b.onclick = function () { o.run(b); };
      bar.appendChild(b);
    });
    if (focused && buttons[focused] && bar.contains(buttons[focused])) { buttons[focused].focus({ preventScroll: true }); }
    roving.sync();
  }

  // ================================================================================================ the place

  function rectOf(l, t, r, b) { return { left: l, top: t, right: r, bottom: b }; }

  function touches(a, b) { return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }

  function frameOfSelection() {
    return app.sel.reduce(function (u, id) {
      var r = D.canvas.clientRectOf(id);
      if (!r) { return u; }
      return u ? rectOf(Math.min(u.left, r.left), Math.min(u.top, r.top), Math.max(u.right, r.right), Math.max(u.bottom, r.bottom)) : rectOf(r.left, r.top, r.right, r.bottom);
    }, null);
  }

  /** How many of ten points under the bar lie on something else that can be clicked; what the selection lies on is ground and does not count. */
  function covered(x, y, w, h, frame) {
    var n = 0;
    for (var i = 0; i < 10; i++) {
      var hit = D.canvas.hitTest(D.canvas.toDoc(x + w * (0.1 + 0.2 * (i % 5)), y + h * (i < 5 ? 0.15 : 0.85)));
      if (!hit || app.isSelected(hit.id) || D.canvas.isBackground(hit)) { continue; }
      var r = D.canvas.clientRectOf(hit.id);
      if (!r || r.left > frame.left || r.top > frame.top || r.right < frame.right || r.bottom < frame.bottom) { n++; }
    }
    return n;
  }

  /** Where the bar (w x h) goes, in client pixels, or null: the free place closest to the frame, above rather than below, below rather than beside, and rather not on a neighbour. */
  function findPlace(w, h) {
    var frame = frameOfSelection();
    var v = viewport.getBoundingClientRect();
    var view = rectOf(v.left + EDGE, v.top + EDGE, v.left + viewport.clientWidth - EDGE, v.top + viewport.clientHeight - EDGE);
    if (!frame || !touches(frame, view)) { return null; }
    var taken = D.$$('#dt-overlay [data-handle], .dt-warnbar:not([hidden]) > *').map(function (el) { var r = el.getBoundingClientRect(); return rectOf(r.left, r.top, r.right, r.bottom); });
    var best = null;
    var offer = function (x, y, cost) {
      if (x < view.left || y < view.top || x + w > view.right || y + h > view.bottom) { return; }
      if (best && cost >= best.cost) { return; }   // the look at the neighbours only makes a place worse
      cost += 10 * covered(x, y, w, h, frame);
      if (!best || cost < best.cost) { best = { x: Math.round(x), y: Math.round(y), cost: cost }; }
    };
    /** Away from the frame in direction d until no handle is covered. */
    var push = function (at, d) {
      for (var i = 0; i <= taken.length; i++) {
        var box = rectOf(at.x, at.y, at.x + w, at.y + h);
        var hit = taken.filter(function (t) { return touches(t, box); });
        if (!hit.length) { return at; }
        if (d.y) { at.y = d.y < 0 ? Math.min.apply(null, hit.map(function (t) { return t.top; })) - h - 1 : Math.max.apply(null, hit.map(function (t) { return t.bottom; })) + 1; }
        else { at.x = d.x < 0 ? Math.min.apply(null, hit.map(function (t) { return t.left; })) - w - 1 : Math.max.apply(null, hit.map(function (t) { return t.right; })) + 1; }
      }
      return at;
    };
    var middle = (frame.left + frame.right - w) / 2;
    // centred on the frame, or just beside a handle that stands in the way there (the rotate handle)
    var columns = taken.reduce(function (list, t) { return list.concat([t.left - w - 1, t.right + 1]); }, [middle]).map(function (x) { return D.clamp(x, view.left, Math.max(view.left, view.right - w)); });
    columns.forEach(function (x) {
      if (x + w < frame.left || x > frame.right) { return; }
      var aside = Math.abs(x - D.clamp(middle, view.left, Math.max(view.left, view.right - w))) * 0.4;
      var up = push({ x: x, y: frame.top - GAP - h }, { y: -1 });
      offer(up.x, up.y, frame.top - up.y - h + aside);
      var down = push({ x: x, y: frame.bottom + GAP }, { y: 1 });
      offer(down.x, down.y, down.y - frame.bottom + aside + 24);
    });
    if (best) { return best; }
    var y = D.clamp(frame.top, view.top, Math.max(view.top, view.bottom - h));
    var right = push({ x: frame.right + GAP, y: y }, { x: 1 });
    offer(right.x, right.y, right.x - frame.right);
    var left = push({ x: frame.left - GAP - w, y: y }, { x: -1 });
    offer(left.x, left.y, frame.left - left.x - w);
    return best;
  }

  function show(next) {
    if (next === state) { return; }
    var had = bar.contains(document.activeElement);
    state = next;
    bar.classList.toggle('is-shown', state === 'shown');
    // the bar went away under the keyboard (deleted, a drag began): its keys go to the canvas
    if (had && state !== 'shown') { viewport.focus({ preventScroll: true }); }
  }

  function update() {
    if (!app.doc || !app.editable() || !app.sel.length || D.canvas.isBusy()) { show('off'); return; }
    draw(commands());
    var at = findPlace(bar.offsetWidth, bar.offsetHeight);
    if (!at) { show('homeless'); return; }
    var s = stage.getBoundingClientRect();
    bar.style.setProperty('left', (at.x - Math.round(s.left)) + 'px');
    bar.style.setProperty('top', (at.y - Math.round(s.top)) + 'px');
    show('shown');
  }

  function init(theApp, theViewport) {
    app = theApp;
    viewport = theViewport;
    stage = viewport.parentNode;
    bar = D.el('div', { class: 'dt-quick', id: 'dt-quick', role: 'toolbar', 'aria-label': say('Befehle für die Auswahl') });
    viewport.insertAdjacentElement('afterend', bar);   // the next stop of the Tab key after the canvas
    roving = D.ui.roving(bar, function () { return D.$$('button', bar); });
    // like the toolbar: the bar does not take the focus from the canvas (the arrow keys go on moving the element)
    bar.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
    bar.addEventListener('pointerdown', D.canvas.onFinger);
    bar.addEventListener('pointermove', D.canvas.onFinger);
    bar.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    bar.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); viewport.focus({ preventScroll: true }); } });
    var soon = D.rafOnce(update);
    app.on('overlay', update);
    app.on('readonly', soon);
    viewport.addEventListener('scroll', soon, { passive: true });
    update();
  }

  D.quickbar = {
    init: init,
    commands: commands,
    /** Something is selected and could be changed, but the bar finds no place at it. */
    homeless: function () { return state === 'homeless'; },
    element: function () { return bar; },
  };
})();
