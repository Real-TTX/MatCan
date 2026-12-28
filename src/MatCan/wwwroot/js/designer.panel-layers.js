/* MatCan editor, part 10c: the panel "Ebenen": the stack of the current page as a tree (groups with their children), top = in front. Click selects (a child of a group selects the
   child), drag at the grip reorders - also into a group, out of a group, onto another group - and the buttons lock, hide and rename (double click on the name). Arrow up/down on the grip
   moves the layer one step. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var collapsed = new Set();      // ids of groups that are folded in the tree

  D.panels.register({
    id: 'layers', title: say('Ebenen'), label: say('Ebenen'), icon: 'layers', order: 60,
    build: function (host, api) {
      var app = api.app;
      var editing = null;
      var head = D.el('div', { class: 'dt-pbar dt-pbar--row' }, [D.el('h3', { class: 'dt-psec__title', id: 'dt-layers-title' }), D.el('span', { class: 'dt-pane__count mat-muted', id: 'dt-layers-count' })]);
      var list = D.el('ul', { class: 'dt-layers', role: 'tree', 'aria-labelledby': 'dt-layers-title' });
      host.appendChild(head);
      host.appendChild(list);
      host.appendChild(D.el('p', { class: 'dt-pnote', text: say('Oben liegt vorn. Ziehe am Griff, um umzuordnen. Ein Doppelklick auf den Namen benennt um.') }));

      var rows = [];
      var rowOf = function (id) { return rows.find(function (r) { return r.id === id; }); };

      var pick = function (id, isMore) {
        if (isMore) { app.toggleSelect(id); } else { app.select([id]); }
        D.canvas.reveal(id);
      };
      var fold = function (id) { if (collapsed.has(id)) { collapsed.delete(id); } else { collapsed.add(id); } draw(); };
      var step = function (id, isUp) {
        app.select([id]);
        app.order(isUp ? 'forward' : 'backward');
      };
      /** A row inside the group (or the node itself) is no place for it. */
      var isOwn = function (node, row) { return row.id === node.id || (node.type === 'group' && D.walk(node.children, function (n) { return n.id !== row.id; }) === false); };
      var place = function (id, row, where) {
        if (where === 'into') { app.moveNode(id, row.id, row.node.children.length); return; }
        // the list is shown top first: "above" a row = a higher index in its list
        app.moveNode(id, row.parentId, where === 'above' ? row.index + 1 : row.index);
      };

      // for the window of a program that draws the layers itself (designer.side.js)
      D.ui.tell(list, {
        kind: 'layers', off: function () { return !app.editable(); },
        rows: function () {
          return rows.map(function (r) { return { id: r.id, title: D.elementTitle(r.node), icon: D.elementIcon(r.node), depth: r.depth, open: r.node.type === 'group' ? !collapsed.has(r.id) : null, hidden: !!r.node.hidden, dim: r.el.classList.contains('is-hidden'), locked: !!r.node.locked, selected: app.isSelected(r.id) }; });
        },
        press: function (id, what) {
          var row = rowOf(id);
          if (!row) { return; }
          if (what === 'fold') { if (row.node.type === 'group') { fold(id); } return; }
          if (what === 'pick' || what === 'more') { pick(id, what === 'more'); return; }
          if (!app.editable()) { return; }
          if (what === 'eye') { app.toggleHidden([id]); } else if (what === 'lock') { app.toggleLock([id]); } else if (what === 'up' || what === 'down') { step(id, what === 'up'); }
        },
        move: function (id, to, where) {
          var from = rowOf(id);
          var row = rowOf(to);
          if (from && row && !isOwn(from.node, row) && (where !== 'into' || row.node.type === 'group')) { place(id, row, where); }
        },
        rename: function (id, name) { var row = rowOf(id); var words = String(name || '').trim().slice(0, 80); if (row && words !== (row.node.name || D.elementTitle(row.node))) { app.rename(id, words); } },
      });

      var draw = function () {
        if (editing) { return; }
        D.empty(list);
        rows = [];
        var page = app.page();
        D.$('#dt-layers-title', host).textContent = page.name || say('Seite {0}', app.pageIndex + 1);
        D.$('#dt-layers-count', host).textContent = String(D.countNodes(page.elements));
        if (!page.elements.length) { list.appendChild(D.el('li', { class: 'dt-empty', role: 'presentation', text: say('Auf dieser Seite ist noch nichts. Füge links Elemente, Text oder Bilder hinzu.') })); return; }
        var walk = function (items, depth, parentId, parentHidden) {
          for (var i = items.length - 1; i >= 0; i--) {
            addRow(items[i], i, items, depth, parentId, parentHidden);
          }
        };
        var addRow = function (e, index, siblings, depth, parentId, parentHidden) {
          var editable = app.editable();
          var isGroup = e.type === 'group';
          var open = isGroup && !collapsed.has(e.id);
          var title = D.elementTitle(e);
          var grip = D.el('button', { type: 'button', class: 'dt-layer__grip', title: say('Ziehen, um die Reihenfolge zu ändern (oder Pfeil auf/ab)'), 'aria-label': say('Reihenfolge von {0} ändern', title), disabled: !editable }, D.icon('grip-vertical'));
          var chev = isGroup ? D.el('button', { type: 'button', class: 'dt-layer__chev', title: open ? say('Gruppe einklappen') : say('Gruppe aufklappen'), 'aria-label': (open ? say('Einklappen: ') : say('Aufklappen: ')) + title, 'aria-expanded': String(open) }, D.icon(open ? 'chevron-down' : 'chevron-right')) : D.el('span', { class: 'dt-layer__chev dt-layer__chev--none' });
          var name = D.el('button', { type: 'button', class: 'dt-layer__name', text: title, title: title });
          var eye = D.el('button', { type: 'button', class: 'dt-layer__toggle' + (e.hidden ? ' is-on' : ''), title: e.hidden ? say('Einblenden') : say('Ausblenden'), 'aria-label': (e.hidden ? say('Einblenden: ') : say('Ausblenden: ')) + title, 'aria-pressed': String(e.hidden), disabled: !editable }, D.icon(e.hidden ? 'eye-off' : 'eye'));
          var lock = D.el('button', { type: 'button', class: 'dt-layer__toggle' + (e.locked ? ' is-on' : ''), title: e.locked ? say('Entsperren') : say('Sperren'), 'aria-label': (e.locked ? say('Entsperren: ') : say('Sperren: ')) + title, 'aria-pressed': String(e.locked), disabled: !editable }, D.icon(e.locked ? 'lock' : 'lock-open'));
          var li = D.el('li', {
            class: 'dt-layer' + (app.isSelected(e.id) ? ' is-selected' : '') + (e.hidden || parentHidden ? ' is-hidden' : '') + (e.locked ? ' is-locked' : '') + (isGroup ? ' is-group' : ''),
            'data-id': e.id, role: 'treeitem', 'aria-level': depth + 1, 'aria-selected': String(app.isSelected(e.id)), 'aria-expanded': isGroup ? String(open) : null, css: { '--dt-depth': depth },
          }, [grip, chev, D.el('span', { class: 'dt-layer__icon' }, D.icon(D.elementIcon(e))), name, eye, lock]);
          li.addEventListener('click', function (ev) {
            if (ev.target.closest('.dt-layer__toggle, .dt-layer__grip, .dt-layer__chev, input')) { return; }
            pick(e.id, ev.shiftKey || ev.ctrlKey || ev.metaKey);
          });
          name.addEventListener('dblclick', function () { if (editable) { rename(li, e); } });
          chev.addEventListener('click', function () { fold(e.id); });
          eye.addEventListener('click', function () { app.toggleHidden([e.id]); });
          lock.addEventListener('click', function () { app.toggleLock([e.id]); });
          grip.addEventListener('keydown', function (ev) {
            if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') { return; }
            ev.preventDefault();
            step(e.id, ev.key === 'ArrowUp');
            var again = D.$('.dt-layer[data-id="' + e.id + '"] .dt-layer__grip', list);
            if (again) { again.focus(); }
          });
          grip.addEventListener('pointerdown', function (ev) { startDrag(ev, e, li); });
          list.appendChild(li);
          rows.push({ id: e.id, el: li, node: e, parentId: parentId, index: index, siblings: siblings, depth: depth });
          if (isGroup && open) { walk(e.children, depth + 1, e.id, e.hidden || parentHidden); }
        };
        walk(page.elements, 0, null, false);
      };

      var rename = function (li, e) {
        var nameBtn = D.$('.dt-layer__name', li);
        var input = D.el('input', { type: 'text', class: 'mat-input mat-input--sm dt-layer__input', value: e.name || D.elementTitle(e), maxlength: 80, 'aria-label': say('Name der Ebene') });
        editing = { id: e.id };
        li.replaceChild(input, nameBtn);
        input.focus();
        input.select();
        var done = false;
        var finish = function (commit) {
          if (done) { return; }
          done = true;
          editing = null;
          if (commit && input.value.trim() !== (e.name || D.elementTitle(e))) { app.rename(e.id, input.value.trim()); } else { draw(); }
        };
        input.addEventListener('keydown', function (ev) {
          ev.stopPropagation();
          if (ev.key === 'Enter') { ev.preventDefault(); finish(true); } else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
        });
        input.addEventListener('blur', function () { finish(true); });
      };

      // ---- drag and drop of a layer: before / after a row, or into a group (middle of the group row)
      var startDrag = function (ev, node, li) {
        if (ev.button !== 0 || !app.editable()) { return; }
        ev.preventDefault();
        var grip = ev.currentTarget;
        var state = { moved: false, target: null };
        var line = D.el('li', { class: 'dt-layers__line', 'aria-hidden': 'true' });
        try { grip.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
        var targetFor = function (y) {
          for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            var r = row.el.getBoundingClientRect();
            if (y < r.top || y > r.bottom) { continue; }
            if (isOwn(node, row)) { return null; }
            var rel = (y - r.top) / r.height;
            if (row.node.type === 'group' && rel > 0.3 && rel < 0.7) { return { row: row, kind: 'into' }; }
            return { row: row, kind: rel < 0.5 ? 'above' : 'below' };
          }
          return null;
        };
        var move = function (e) {
          if (!state.moved && Math.abs(e.clientY - ev.clientY) < 4) { return; }
          state.moved = true;
          li.classList.add('is-dragging');
          D.$$('.is-drop-into', list).forEach(function (x) { x.classList.remove('is-drop-into'); });
          if (line.parentNode) { line.parentNode.removeChild(line); }
          state.target = targetFor(e.clientY);
          var t = state.target;
          if (!t) { return; }
          if (t.kind === 'into') { t.row.el.classList.add('is-drop-into'); return; }
          line.style.setProperty('--dt-depth', t.row.depth);
          if (t.kind === 'above') { list.insertBefore(line, t.row.el); } else { list.insertBefore(line, t.row.el.nextSibling); }
        };
        var end = function (e, cancelled) {
          grip.removeEventListener('pointermove', move);
          grip.removeEventListener('pointerup', up);
          grip.removeEventListener('pointercancel', cancel);
          li.classList.remove('is-dragging');
          D.$$('.is-drop-into', list).forEach(function (x) { x.classList.remove('is-drop-into'); });
          if (line.parentNode) { line.parentNode.removeChild(line); }
          if (!state.moved || cancelled || !state.target) { return; }
          place(node.id, state.target.row, state.target.kind);
        };
        var up = function (e) { end(e, false); };
        var cancel = function (e) { end(e, true); };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', cancel);
      };

      draw();
      api.on('doc', function (ev) { if (ev.structure || ev.reason === 'load' || ev.reason === 'history') { draw(); } });
      api.on('page', draw);
      api.on('selection', function () {
        D.$$('.dt-layer', list).forEach(function (li) {
          var on = app.isSelected(li.getAttribute('data-id'));
          li.classList.toggle('is-selected', on);
          li.setAttribute('aria-selected', String(on));
        });
        // a child that gets selected opens its groups
        var open = false;
        app.sel.forEach(function (id) { var r = app.locate(id, false); if (r) { r.chain.forEach(function (g) { if (collapsed.has(g.id)) { collapsed.delete(g.id); open = true; } }); } });
        if (open) { draw(); }
      });
      api.on('readonly', draw);
    },
  });
})();
