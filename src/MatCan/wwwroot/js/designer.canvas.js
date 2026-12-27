/* MatCan editor, part 2: the canvas. The current page is drawn by DtEngine (mode 'editor') into #dt-page; a separate overlay <svg> (#dt-overlay, screen pixels)
   carries hover and selection outlines, the resize handles, the rotate handle, the lock button, the marquee, the snapping guides and the distance markers. All pointer work (mouse, pen,
   touch) happens here: hit testing by element geometry (groups and their children, rotation included, topmost first), move / resize / rotate gestures (Shift = axis,
   Alt = copy), snapping (edges, centres, equal spacing), zoom and pan, inline text editing, a long press that opens the context menu.
   During a drag the document is changed live but the engine is NOT run: the overlay moves and the <g> of the node gets a transform; the engine draws again when the
   pointer is released (resize: once per frame). A node inside a group lives in the frame of that group (page coordinates before the group's rotation): the pointer
   is converted into that frame (D.toFrame) and the overlay back to the page (D.toWorld). Events emitted: 'contextmenu' {x, y, node, chain}, 'node:dblclick' {node}. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var MIN_ZOOM = 0.05;
  var MAX_ZOOM = 8;
  var DRAG_SLOP = 3;          // screen px before a press becomes a drag
  var LONG_PRESS_MS = 500;
  var HANDLES = {
    nw: { sx: -1, sy: -1 }, n: { sx: 0, sy: -1 }, ne: { sx: 1, sy: -1 },
    e: { sx: 1, sy: 0 }, se: { sx: 1, sy: 1 }, s: { sx: 0, sy: 1 },
    sw: { sx: -1, sy: 1 }, w: { sx: -1, sy: 0 },
  };

  var app, viewport, stage, sheet, page, overlay;
  var gMap = new Map();
  var renderBusy = false;
  var renderQueued = false;
  var renderPromise = Promise.resolve();
  var renderCount = 0;
  var gesture = null;
  var hover = null;
  var guides = [];
  var marquee = null;
  var badge = null;
  var spaceDown = false;
  var touches = new Map();
  var pinch = null;
  var lastTap = null;
  var longPress = null;
  var lastMenuAt = 0;
  var releaseIgnored = false; // a long press opened the menu and the finger has not left the screen yet
  var coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)') : { matches: false };
  var textEdit = null;
  var lastFitSize = '';
  var lastWarnings = '';
  var pageSignature = '';
  var engineWarnings = [];
  var rotateAt = 0;           // the side of the selection the rotate handle sits on (index of rotateSides); it stays there during a gesture
  var modal = null;           // a mode that owns the pointer (crop mode): { onDown(ev), hideOverlay }

  // ================================================================================================ sizes, zoom, pan

  function applySize() {
    if (!app.doc) { return; }
    var k = app.scale();
    sheet.style.setProperty('width', D.round(app.doc.width * k, 2) + 'px');
    sheet.style.setProperty('height', D.round(app.doc.height * k, 2) + 'px');
  }

  function sheetRect() { return sheet.getBoundingClientRect(); }

  function toDoc(clientX, clientY) {
    var r = sheetRect();
    var k = app.scale();
    return { x: (clientX - r.left) / k, y: (clientY - r.top) / k };
  }

  function toClient(p) {
    var r = sheetRect();
    var k = app.scale();
    return { x: r.left + p.x * k, y: r.top + p.y * k };
  }

  function fitZoom() {
    var cs = window.getComputedStyle(stage);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    var availW = Math.max(60, viewport.clientWidth - padX);
    var availH = Math.max(60, viewport.clientHeight - padY);
    var ppu = D.pxPerUnit(app.unit());
    var z = Math.min(availW / (app.doc.width * ppu), availH / (app.doc.height * ppu));
    return D.clamp(Math.floor(z * 1000) / 1000, MIN_ZOOM, MAX_ZOOM);
  }

  function centreScroll() {
    viewport.scrollLeft = Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2);
    viewport.scrollTop = Math.max(0, (viewport.scrollHeight - viewport.clientHeight) / 2);
  }

  /** Sets the zoom; focus = client point that stays where it is (wheel, pinch, buttons: the centre of the view). */
  function setZoom(z, focus, fit) {
    z = D.clamp(z, MIN_ZOOM, MAX_ZOOM);
    var changed = Math.abs(z - app.zoom) > 0.0001;
    app.fitMode = !!fit;
    if (!changed) { app.emit('zoom'); return; }
    var r = sheetRect();
    var vr = viewport.getBoundingClientRect();
    var f = focus || { x: vr.left + vr.width / 2, y: vr.top + vr.height / 2 };
    var fx = r.width ? (f.x - r.left) / r.width : 0.5;
    var fy = r.height ? (f.y - r.top) / r.height : 0.5;
    app.zoom = z;
    applySize();
    if (fit) {
      centreScroll();
    } else {
      var n = sheetRect();
      viewport.scrollLeft += (n.left + fx * n.width) - f.x;
      viewport.scrollTop += (n.top + fy * n.height) - f.y;
    }
    drawOverlay();
    placeTextEdit();
    app.emit('zoom');
  }

  function fit() { if (app.doc) { setZoom(fitZoom(), null, true); } }

  function zoomBy(factor, focus) { setZoom(app.zoom * factor, focus, false); }

  function stepZoom(direction, focus) {
    var steps = [0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
    var z = app.zoom;
    var next = direction > 0 ? steps.find(function (s) { return s > z + 0.001; }) : steps.slice().reverse().find(function (s) { return s < z - 0.001; });
    setZoom(next || (direction > 0 ? MAX_ZOOM : MIN_ZOOM), focus, false);
  }

  // ================================================================================================ rendering

  function indexGroups(svg) {
    gMap = new Map();
    D.$$('g[data-el-id]', svg).forEach(function (g) { gMap.set(g.getAttribute('data-el-id'), g); });
    if (textEdit) {
      var g = gMap.get(textEdit.id);
      if (g) { g.setAttribute('display', 'none'); }
    }
  }

  function render() {
    if (!app.doc) { return Promise.resolve(); }
    if (renderBusy) { renderQueued = true; return renderPromise; }
    renderBusy = true;
    app.values = app.computeValues();
    renderCount++;
    engineWarnings = [];
    renderPromise = window.DtEngine.renderInto(page, app.doc, app.values, {
      page: app.pageIndex, mode: 'editor', idPrefix: 'ed' + renderCount, assetUrl: app.assetUrl, fonts: app.fonts, icon: D.icons.body,
      onWarning: function (message, elementId) { engineWarnings.push({ message: message, elementId: elementId }); },
    }).then(function (svg) {
      indexGroups(svg);
      page.classList.add('is-ready');
      computeWarnings();
      drawOverlay();
      placeTextEdit();
      rebaseGesture();
    }).catch(function (err) {
      if (window.console) { console.error('designer render', err); }
    }).then(function () {
      renderBusy = false;
      if (renderQueued) { renderQueued = false; return render(); }
      app.emit('rendered');
      return undefined;
    });
    return renderPromise;
  }

  var renderSoon = D.rafOnce(function () { render(); });

  /** Problems the preview shows: placeholders without a field, images that the library does not have, codes that cannot be drawn. */
  function computeWarnings() {
    var warnings = [];
    var used = window.DtEngine.fieldsUsed(app.doc);
    used.forEach(function (u) {
      if (!u.defined) { warnings.push({ kind: 'field', key: u.key, text: say('Der Platzhalter „{0}“ hat kein Feld.', u.key) }); }
    });
    var values = app.values || {};
    var valueOf = function (key) {
      var lower = D.lower(key);
      var found = Object.keys(values).find(function (k) { return D.lower(k) === lower; });
      var f = D.fieldByKey(app.doc, key);
      return found === undefined ? '' : window.DtEngine.formatValue(f, values[found], app.doc.locale).trim();
    };
    var seen = new Set();
    var checkAsset = function (key, where) {
      if (!key || !app.assetsComplete) { return; }
      var id = D.lower(key);
      if (app.assetByKey(key) || seen.has(id)) { return; }
      seen.add(id);
      warnings.push({ kind: 'asset', key: key, text: say('Das Bild „{0}“ ({1}) gibt es nicht in den Uploads.', key, where) });
    };
    D.walk(app.elements(), function (e) {
      if (e.hidden) { return; }
      var sources = e.type === 'image' ? [e.source] : (e.type === 'imageStrip' ? e.items : []);
      sources.forEach(function (s) {
        if (!s) { return; }
        if (s.asset) { checkAsset(s.asset, D.elementTitle(e)); }
        else if (s.field) { checkAsset(valueOf(s.field), say('Feld {0}', s.field)); }
      });
    });
    var bg = app.page().background;
    if (bg.asset) { checkAsset(bg.asset, say('Hintergrund')); }
    engineWarnings.forEach(function (w) {
      if (/^Medium "/.test(w.message) || /Platzhalter/.test(w.message)) { return; }
      warnings.push({ kind: 'engine', elementId: w.elementId, text: w.message });
    });
    if (app.preview.list && app.preview.rows.length) {
      var columns = new Set((app.preview.list.columns || []).map(function (c) { return D.lower(c.key); }));
      var missingColumns = used.filter(function (u) { return !columns.has(D.lower(u.key)); }).map(function (u) { return u.key; });
      if (missingColumns.length) { warnings.push({ kind: 'column', key: missingColumns.join(', '), text: say('Die Datenliste hat keine Spalte für: {0}.', missingColumns.join(', ')) }); }
    }
    var signature = JSON.stringify(warnings);
    if (signature === lastWarnings) { return; }
    lastWarnings = signature;
    app.warnings = warnings;
    app.emit('warnings');
  }

  // ================================================================================================ hit testing

  function pointTolerance() { return (coarse.matches ? 10 : 5) / app.scale(); }

  function segmentDistance(p, a, b) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var len2 = dx * dx + dy * dy;
    var t = len2 === 0 ? 0 : D.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function halfStroke(e) { return window.DtEngine.ptToUnit(e.strokeWidth, app.unit()) / 2; }

  /** How far a point is from an element, in page units: 0 = on it. A line and an unfilled rectangle or ellipse are only their outline. */
  function hitDistance(e, p) {
    var l = D.toLocal(e, p);
    var hw = e.w / 2;
    var hh = e.h / 2;
    var dx = Math.abs(l.x) - hw;
    var dy = Math.abs(l.y) - hh;
    var outside = Math.hypot(Math.max(0, dx), Math.max(0, dy));
    if (e.type !== 'shape') { return outside; }
    if (e.shape === 'line') { return Math.max(0, segmentDistance(l, { x: -hw, y: -hh }, { x: hw, y: hh }) - halfStroke(e)); }
    if (e.shape === 'ellipse' && hw > 0 && hh > 0) {
      // to the outline, negative inside (first order: exact for a circle and on the axes, close enough elsewhere)
      var rho = Math.hypot(l.x / hw, l.y / hh);
      var rim = rho > 0.001 ? (rho - 1) * rho / Math.hypot(l.x / (hw * hw), l.y / (hh * hh)) : -Math.min(hw, hh);
      return Math.max(0, e.fill ? rim : Math.abs(rim) - halfStroke(e));
    }
    if (e.shape === 'rect' && !e.fill) { return Math.max(0, (outside || -Math.max(dx, dy)) - halfStroke(e)); }
    return outside;
  }

  /** A group around the node that is locked, the outermost first: a click never goes into it, it means the group. */
  function lockedAround(chain) { return chain.find(function (g) { return g.locked; }) || null; }

  /** What a click on this node takes hold of cannot be moved: it is locked itself or lies in a locked group. (A locked part of a group goes along with the group.) */
  function isPinned(node, chain) { return !!lockedAround(chain) || (node.locked && pick({ node: node, chain: chain }, false) === node); }

  /** The same for a node by its id (the selection). */
  function isFixed(id) { var r = app.locate(id, false); return !!r && (r.el.locked || !!lockedAround(r.chain)); }

  /**
   * What the finger may mean, topmost first: { node, chain, d, z } with d = the distance and z = the place in the pile (0 = on top). Only the pinned or only the other nodes (o.pinned).
   * The search ends at the first node that is hit exactly (d = 0): what lies below is covered.
   */
  function collectHits(list, p, tol, o, chain, out) {
    for (var i = list.length - 1; i >= 0; i--) {
      var e = list[i];
      if (e.hidden || !gMap.has(e.id)) { continue; }
      if (e.type === 'group') {
        if (collectHits(e.children, D.groupBackward(e, p), tol, o, chain.concat([e]), out)) { return true; }
        continue;
      }
      var z = o.z++;
      var d = hitDistance(e, p);
      if (d > tol || isPinned(e, chain) !== o.pinned) { continue; }
      out.push({ node: e, chain: chain, d: d, z: z });
      if (d === 0) { return true; }
    }
    return false;
  }

  /** Nothing but a stroke: nobody hits it exactly, so the place right next to it counts for it. */
  function isThin(e) {
    if (e.type !== 'shape') { return false; }
    return e.shape === 'line' || (!e.fill && (e.shape === 'rect' || e.shape === 'ellipse')) || Math.min(e.w, e.h) * app.scale() <= 4;
  }

  /** The point is on the words of a text, not on the empty rest of its box. */
  function onWords(hit, p) {
    var g = gMap.get(hit.node.id);
    var b = null;
    try { b = g.getBBox(); } catch (err) { /* not drawn */ }
    if (!b) { return true; }
    var l = D.toLocal(hit.node, D.toFrame(hit.chain, p));
    var x = hit.node.x + hit.node.w / 2 + l.x;
    var y = hit.node.y + hit.node.h / 2 + l.y;
    return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
  }

  /**
   * The point is exactly on `under`, but `near`, in front of it, is only a few pixels away: is `near` meant all the same? Yes for a small thing that lies on it (the text of a card, a star on
   * a coloured area) and for a thin line, as long as the point is closer to the line than to the middle of `under`. No for its neighbour (the next line of a list): there the exact hit counts.
   */
  function meantBeside(near, under, p) {
    var e = under.node;
    if (isThin(e)) { return false; }
    var centre = D.toWorld(near.chain, { x: near.node.x + near.node.w / 2, y: near.node.y + near.node.h / 2 });
    var c = D.toLocal(e, D.toFrame(under.chain, centre));
    var liesOnIt = Math.abs(c.x) <= e.w / 2 && Math.abs(c.y) <= e.h / 2 && near.node.w * near.node.h <= e.w * e.h / 2;
    if (liesOnIt && !(e.type === 'text' && onWords(under, p))) { return true; }
    if (!isThin(near.node)) { return false; }
    var l = D.toLocal(e, D.toFrame(under.chain, p));
    var along = Math.max(0, (e.w - e.h) / 2);
    var across = Math.max(0, (e.h - e.w) / 2);
    return near.d < segmentDistance(l, { x: -along, y: -across }, { x: along, y: across });
  }

  function bestHit(p, pinned) {
    var hits = [];
    var exact = collectHits(app.elements(), p, pointTolerance(), { pinned: pinned, z: 0 }, [], hits) ? hits.pop() : null;
    var best = null;
    hits.forEach(function (h) { if ((!best || h.d < best.d) && (!exact || meantBeside(h, exact, p))) { best = h; } });
    return best || exact;
  }

  /** Something locked as large as the page (or as one side of a folded card): the picture behind everything, a pattern, the frame around the page. A click means it only where nothing else lies. */
  function isBackground(node, chain) {
    var b = D.boxOfPoints(D.worldCorners(node, chain || nodeChain(node.id)));
    var doc = app.doc;
    var pw = doc.fold === 'vertical' ? doc.width / 2 : doc.width;
    var ph = doc.fold === 'horizontal' ? doc.height / 2 : doc.height;
    var across = Math.min(b.x + b.w, doc.width) - Math.max(b.x, 0);
    var down = Math.min(b.y + b.h, doc.height) - Math.max(b.y, 0);
    return isPinned(node, chain || nodeChain(node.id)) && across >= pw * 0.8 && down >= ph * 0.8;
  }

  /**
   * The deepest node under a point (page units): { node, chain } or null. What lies exactly under the point counts first; the tolerance only helps where nothing is hit (then the NEAREST
   * node counts, not the topmost) or for something small in front of what is hit (meantBeside). Hidden and not drawn nodes are skipped.
   * What is locked can be hit too, but it never hides what can be moved: a background loses against everything, and in front of something smaller the smaller one counts (the words behind a frame).
   */
  function hitDeep(p) {
    var free = bestHit(p, false);
    var pinned = bestHit(p, true);
    var best = free || pinned;
    if (free && pinned && !isBackground(pinned.node, pinned.chain)) {
      if (free.d === 0) { best = pinned.d === 0 && pinned.z < free.z && pinned.node.w * pinned.node.h < free.node.w * free.node.h ? pinned : free; }
      else if (pinned.d === 0) { best = meantBeside(free, pinned, p) ? free : pinned; }
      else { best = pinned.d < free.d ? pinned : free; }
    }
    return best ? { node: best.node, chain: best.chain } : null;
  }

  /** The group the selection lives in (a click on its other children selects the child, not the whole group), or null. */
  function enteredGroup() {
    var chain = app.sel.length ? app.selectionChain() : [];
    return chain.length ? chain[chain.length - 1] : null;
  }

  /** A locked thing this large is ground like the page: a drag that starts on it draws the marquee. A smaller one is simply selected, and stays where it is. */
  function startsMarquee(node) {
    var b = D.boxOfPoints(D.worldCorners(node, nodeChain(node.id)));
    return b.w * b.h >= app.doc.width * app.doc.height / 4 || isBackground(node);
  }

  /** What a click on a hit selects: the top-level node (a whole group), the child directly in the entered group, or with deep the node itself. A locked group stays closed. */
  function pick(h, deep) {
    if (!h) { return null; }
    var shut = lockedAround(h.chain);
    if (shut) { return shut; }
    if (deep) { return h.node; }
    var entered = enteredGroup();
    if (entered) {
      var at = h.chain.findIndex(function (g) { return g.id === entered.id; });
      if (at >= 0) { return at + 1 < h.chain.length ? h.chain[at + 1] : h.node; }
    }
    return h.chain.length ? h.chain[0] : h.node;
  }

  /** The topmost node under a point (document units) the way a click would select it. */
  function hitTest(p, options) {
    return pick(hitDeep(p), !!(options && options.deep));
  }

  // ================================================================================================ overlay

  var drawOverlaySoon = D.rafOnce(function () { drawOverlayNow(); app.emit('overlay'); });   // the bar at the element (designer.quickbar.js) keeps out of the way of what was drawn
  function drawOverlay() { drawOverlaySoon(); }

  function box(e) { return { x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation || 0 }; }

  function handlePoint(b, name) {
    var s = HANDLES[name];
    var c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    var v = D.rotateVec({ x: s.sx * b.w / 2, y: s.sy * b.h / 2 }, b.rotation);
    return { x: c.x + v.x, y: c.y + v.y };
  }

  function screen(p) { var k = app.scale(); return { x: D.round(p.x * k, 2), y: D.round(p.y * k, 2) }; }

  function polygon(points) { return points.map(function (p) { var s = screen(p); return s.x + ',' + s.y; }).join(' '); }

  function nodeChain(id) { var r = app.locate(id, false); return r ? r.chain : []; }

  /** The corners of a frame on the screen, `out` pixels outside of it. */
  function framePoints(b, chain, out) {
    var ax = axesOf(box(b), chain);
    var hw = b.w * app.scale() / 2 + out;
    var hh = b.h * app.scale() / 2 + out;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (s) {
      return D.round(ax.centre.x + ax.u.x * s[0] * hw + ax.v.x * s[1] * hh, 2) + ',' + D.round(ax.centre.y + ax.u.y * s[0] * hw + ax.v.y * s[1] * hh, 2);
    }).join(' ');
  }

  /** The outline of a frame with a light line around it: the page below can have any colour, the accent of the app too. A thin frame keeps away from its words: the line runs beside it. */
  function outline(layer, cls, b, chain) {
    var off = Math.min(b.w, b.h) * app.scale() < 38 ? 2 : 0;
    layer.appendChild(D.svg('polygon', { class: 'dt-ov-halo', points: framePoints(b, chain, off + 1.7) }));
    layer.appendChild(D.svg('polygon', { class: cls, points: framePoints(b, chain, off) }));
  }

  function drawOverlayNow() {
    D.empty(overlay);
    if (!app.doc || (modal && modal.hideOverlay)) { return; }
    var k = app.scale();
    var editable = app.editable();
    var sel = app.selected();
    var chain = app.selectionChain();
    var gOverlay = function (cls) { return D.svg('g', { class: cls }, null); };
    var layerHints = gOverlay('dt-ov-hints');
    var layerHover = gOverlay('dt-ov-hover');
    var layerSel = gOverlay('dt-ov-sel');
    var layerGuides = gOverlay('dt-ov-guides');
    var layerTop = gOverlay('dt-ov-top');
    [layerHints, layerHover, layerSel, layerGuides, layerTop].forEach(function (g) { overlay.appendChild(g); });

    // An image strip with no source at all draws nothing in the engine: show where it is.
    D.walk(app.elements(), function (e, list, i, c) {
      if (e.type !== 'imageStrip' || e.hidden || e.items.some(Boolean)) { return; }
      layerHints.appendChild(D.svg('polygon', { class: 'dt-ov-hint', points: polygon(D.worldCorners(e, c)) }));
      var centre = screen(D.toWorld(c, { x: e.x + e.w / 2, y: e.y + e.h / 2 }));
      var t = D.svg('text', { class: 'dt-ov-hinttext', x: centre.x, y: centre.y, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
      t.textContent = say('Bildleiste – Bilder hierher ziehen');
      layerHints.appendChild(t);
      if (t.getComputedTextLength() > e.w * app.scale() - 8) { layerHints.removeChild(t); }   // wider than the strip: its outline says enough
    });

    // hover (mouse) and marquee candidates
    var hovered = [];
    if (marquee && marquee.hits) { hovered = marquee.hits; }
    else if (hover && !app.isSelected(hover.node.id) && !gesture && !textEdit) { hovered = [hover.node.id]; }
    hovered.forEach(function (id) {
      var r = app.locate(id, false);
      if (r) { outline(layerHover, 'dt-ov-hover' + (isFixed(id) ? ' is-locked' : ''), r.el, r.chain); }
    });

    // selection
    sel.forEach(function (e) {
      var cls = 'dt-ov-outline' + (isFixed(e.id) ? ' is-locked' : '') + (sel.length > 1 ? ' is-multi' : '');
      var wc = D.worldCorners(e, nodeChain(e.id));
      if (e.type === 'shape' && e.shape === 'line') {
        var a = screen(wc[0]);
        var b = screen(wc[2]);
        layerSel.appendChild(D.svg('line', { class: 'dt-ov-halo is-line', x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
        layerSel.appendChild(D.svg('line', { class: cls, x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
      } else if (!textEdit || textEdit.id !== e.id) {   // the text field has a ring of its own
        outline(layerSel, cls, e, nodeChain(e.id));
      }
      if (editable && e.locked) { drawLock(layerTop, e, wc); }
    });
    // the children of a selected group, faintly
    sel.forEach(function (e) {
      if (e.type !== 'group') { return; }
      var c = nodeChain(e.id).concat([e]);
      e.children.forEach(function (child) { layerHints.appendChild(D.svg('polygon', { class: 'dt-ov-child', points: polygon(D.worldCorners(child, c)) })); });
    });

    var movableNodes = sel.filter(function (e) { return !isFixed(e.id); });
    var showHandles = editable && movableNodes.length > 0 && !textEdit && !(gesture && gesture.type === 'marquee');
    if (showHandles && sel.length === 1) {
      drawHandles(layerTop, sel[0], chain, true);
    } else if (showHandles && movableNodes.length === sel.length && sel.length > 1) {
      var union = D.unionBox(sel.map(D.aabb));
      var frame = { x: union.x, y: union.y, w: union.w, h: union.h, rotation: 0, type: 'union' };
      outline(layerSel, 'dt-ov-group', frame, chain);
      frame.children = sel;
      drawHandles(layerTop, frame, chain, false);
    }

    // guides: alignment lines and distance markers (in the page frame; a group with a transform has none)
    guides.forEach(function (g) {
      if (g.kind === 'gap') {
        var p1 = g.axis === 'x' ? { x: g.from, y: g.at } : { x: g.at, y: g.from };
        var p2 = g.axis === 'x' ? { x: g.to, y: g.at } : { x: g.at, y: g.to };
        var s1 = screen(D.toWorld(chain, p1));
        var s2 = screen(D.toWorld(chain, p2));
        layerGuides.appendChild(D.svg('line', { class: 'dt-ov-gap', x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y }));
        [s1, s2].forEach(function (s) {
          var tick = g.axis === 'x' ? { x1: s.x, x2: s.x, y1: s.y - 4, y2: s.y + 4 } : { y1: s.y, y2: s.y, x1: s.x - 4, x2: s.x + 4 };
          tick.class = 'dt-ov-gap';
          layerGuides.appendChild(D.svg('line', tick));
        });
        var mid = { x: (s1.x + s2.x) / 2, y: (s1.y + s2.y) / 2 };
        var width = g.label.length * 6.2 + 10;
        var labelNode = D.svg('g', { class: 'dt-ov-gaplabel' });
        labelNode.appendChild(D.svg('rect', { x: D.round(mid.x - width / 2, 1), y: D.round(mid.y - 9 - (g.axis === 'x' ? 11 : 0), 1), width: D.round(width, 1), height: 17, rx: 3 }));
        var tx = D.svg('text', { x: D.round(mid.x, 1), y: D.round(mid.y - (g.axis === 'x' ? 11 : 0), 1), 'text-anchor': 'middle', 'dominant-baseline': 'central' });
        tx.textContent = g.label;
        labelNode.appendChild(tx);
        layerGuides.appendChild(labelNode);
        return;
      }
      var a1 = g.axis === 'x' ? { x: g.pos, y: g.from } : { x: g.from, y: g.pos };
      var a2 = g.axis === 'x' ? { x: g.pos, y: g.to } : { x: g.to, y: g.pos };
      var t1 = screen(D.toWorld(chain, a1));
      var t2 = screen(D.toWorld(chain, a2));
      layerGuides.appendChild(D.svg('line', { class: 'dt-ov-guide', x1: t1.x, y1: t1.y, x2: t2.x, y2: t2.y }));
    });

    if (marquee && marquee.rect) {
      var m = marquee.rect;
      layerTop.appendChild(D.svg('rect', { class: 'dt-ov-marquee', x: D.round(m.x * k, 1), y: D.round(m.y * k, 1), width: D.round(m.w * k, 1), height: D.round(m.h * k, 1) }));
    }

    if (badge) {
      var bs = screen(badge);
      var label = D.svg('g', { class: 'dt-ov-badge' });
      var text = D.svg('text', { x: bs.x, y: D.round(bs.y + 22, 1), 'text-anchor': 'middle', 'dominant-baseline': 'central' });
      text.textContent = badge.text;
      var bwidth = badge.text.length * 6.6 + 14;
      label.appendChild(D.svg('rect', { x: D.round(bs.x - bwidth / 2, 1), y: D.round(bs.y + 12, 1), width: D.round(bwidth, 1), height: 20, rx: 4 }));
      label.appendChild(text);
      layerTop.appendChild(label);
    }
  }

  /** The part of the page that can be seen, in overlay pixels. */
  function visibleArea() {
    var v = viewport.getBoundingClientRect();
    var s = sheetRect();
    return { x1: v.left - s.left, y1: v.top - s.top, x2: v.left - s.left + viewport.clientWidth, y2: v.top - s.top + viewport.clientHeight };
  }

  /** The lock at the upper right corner of a locked element that is selected: a click on it unlocks. */
  function drawLock(layer, e, corners) {
    var at = screen(corners[1]);
    var k = app.scale();
    var out = Math.min(e.w, e.h) * k < 60 ? 8 : 0;   // beside a small thing, on the corner of a large one
    var see = visibleArea();
    at = { x: D.clamp(at.x + out, see.x1 + 18, see.x2 - 18), y: D.clamp(at.y - out, see.y1 + 18, see.y2 - 18) };
    var g = D.svg('g', { class: 'dt-ov-lock', 'data-lock': e.id });
    g.appendChild(D.svg('circle', { class: 'dt-handle__halo', cx: at.x, cy: at.y, r: 14 }));
    g.appendChild(D.svg('circle', { class: 'dt-handle', cx: at.x, cy: at.y, r: 12 }));
    g.appendChild(glyphAt('lock', at, 13));
    var hit = D.svg('circle', { class: 'dt-handle__hit dt-cursor-lock', 'data-handle': 'lock', 'data-lock': e.id, cx: at.x, cy: at.y, r: coarse.matches ? 22 : 14 });
    var title = D.svg('title');
    title.textContent = say('Entsperren');
    hit.appendChild(title);
    g.appendChild(hit);
    layer.appendChild(g);
  }

  function glyphAt(icon, at, size) {
    var glyph = D.icon(icon, 'dt-handle__glyph');
    glyph.setAttribute('x', D.round(at.x - size / 2, 2));
    glyph.setAttribute('y', D.round(at.y - size / 2, 2));
    glyph.setAttribute('width', size);
    glyph.setAttribute('height', size);
    return glyph;
  }

  /** Every text of these nodes, inside groups too. */
  function textsOf(nodes) {
    var out = [];
    D.walk(nodes, function (e) { if (e.type === 'text') { out.push(e); } });
    return out;
  }

  /**
   * Which handles a frame of w x h screen pixels gets and where. Its middle must stay free to be dragged, and nobody drags what he cannot see: a small frame has only its corners, and they
   * sit outside of it (out = how far); a tiny one has two. The SHORTER side decides (a line of text is long and thin). A text is as high as its words: it has no handle above and below,
   * and neither has what holds a text, because it grows as a whole.
   */
  function handlePlan(b, w, h) {
    var reach = coarse.matches ? 22 : 11;
    var thin = Math.min(w, h);
    var long = Math.max(w, h);
    if (b.type === 'shape' && b.shape === 'line') { return { names: ['nw', 'se'], out: Math.hypot(w, h) < 2 * reach + 16 ? reach * 0.7 : 0, reach: reach, small: false }; }
    var small = thin < 2 * reach + 16;
    var plan = { small: small, out: small ? D.round(reach * 0.72, 1) : 0, reach: reach, edge: reach, names: small && long < reach + 13 ? ['nw', 'se'] : ['nw', 'ne', 'se', 'sw'] };
    // the hit area of an edge handle never reaches further than a third of the smaller side; beside a thin text it ends before those of the corners
    plan.edge = D.round(small ? Math.min(reach, (h / 2 + plan.out) * 0.62) : Math.max(9, Math.min(reach, 0.32 * thin)), 1);
    if (b.type === 'text') {
      if (!b.curve && w >= 2 * reach && h >= (coarse.matches ? 28 : 10)) { plan.names = ['w', 'e'].concat(plan.names); }
    } else if (!small && !textsOf(b.children || []).length) {
      plan.names = ['n', 'e', 's', 'w'].concat(plan.names);
    }
    return plan;
  }

  /** The two directions of a frame on the screen: u along its width, v along its height (its own rotation and the groups around it taken in). */
  function axesOf(geo, chain) {
    var c = { x: geo.x + geo.w / 2, y: geo.y + geo.h / 2 };
    var at = D.toWorld(chain, c);
    var axis = function (v) {
      var r = D.rotateVec(v, geo.rotation);
      var q = D.toWorld(chain, { x: c.x + r.x, y: c.y + r.y });
      return { x: q.x - at.x, y: q.y - at.y };
    };
    return { centre: screen(at), u: axis({ x: 1, y: 0 }), v: axis({ x: 0, y: 1 }) };
  }

  function drawHandles(layer, b, chain, withRotate) {
    var geo = box(b);
    var k = app.scale();
    var w = geo.w * k;
    var h = geo.h * k;
    var isLine = b.type === 'shape' && b.shape === 'line';
    var plan = handlePlan(b, w, h);
    var ax = axesOf(geo, chain);
    var place = function (s, out) {
      return {
        x: D.round(ax.centre.x + ax.u.x * s.sx * (w / 2 + out) + ax.v.x * s.sy * (h / 2 + out), 2),
        y: D.round(ax.centre.y + ax.u.y * s.sx * (w / 2 + out) + ax.v.y * s.sy * (h / 2 + out), 2),
      };
    };
    var turn = D.round(Math.atan2(ax.u.y, ax.u.x) * 180 / Math.PI, 2);
    plan.names.forEach(function (name) {
      var s = HANDLES[name];
      var corner = s.sx !== 0 && s.sy !== 0;
      if (corner) {
        var p = place(s, plan.out);
        layer.appendChild(D.svg('circle', { class: 'dt-handle__halo', cx: p.x, cy: p.y, r: plan.small ? 6.5 : 7.5 }));
        layer.appendChild(D.svg('circle', { class: 'dt-handle', cx: p.x, cy: p.y, r: plan.small ? 4.5 : 5.5 }));
        layer.appendChild(D.svg('circle', { class: 'dt-handle__hit dt-cursor-' + name, 'data-handle': name, cx: p.x, cy: p.y, r: plan.reach }));
        return;
      }
      // the middle of an edge is a bar along the edge: it stretches, a corner scales
      var q = place(s, plan.small ? 5 : 0);     // beside the first letter of a small line, not on it
      var length = D.round(D.clamp((s.sx ? h : w) * 0.5, 8, 18), 1);
      var bar = function (cls, grow) {
        var bw = (s.sx ? 6 : length) + grow;
        var bh = (s.sx ? length : 6) + grow;
        return D.svg('rect', { class: cls, x: D.round(q.x - bw / 2, 2), y: D.round(q.y - bh / 2, 2), width: bw, height: bh, rx: (6 + grow) / 2, transform: turn ? 'rotate(' + turn + ' ' + q.x + ' ' + q.y + ')' : null });
      };
      layer.appendChild(bar('dt-handle__halo', 4));
      layer.appendChild(bar('dt-handle is-edge', 0));
      var hit = place(s, plan.small ? plan.edge * 0.7 : 0);
      layer.appendChild(D.svg('circle', { class: 'dt-handle__hit dt-cursor-' + name, 'data-handle': name, cx: hit.x, cy: hit.y, r: plan.edge }));
    });
    if (withRotate) {
      // out of sight while something else is dragged: the size stands in its place then
      var away = gesture && gesture.started && gesture.type !== 'rotate';
      var part = D.svg('g', { class: 'dt-ov-rot' + (away ? ' is-away' : '') });
      layer.appendChild(part);
      drawRotate(part, b, chain, ax, isLine, w, h, plan);
    }
  }

  /** The rotate handle: below the element, like in Canva; above or beside it where it would lie on another element that could be clicked there, or outside of the view. */
  function drawRotate(layer, b, chain, ax, isLine, w, h, plan) {
    var gap = (coarse.matches ? 40 : 30) + plan.out;
    var sides;
    if (isLine) {
      // beside the line, square to it: along it the handle would lie on the line
      var length = Math.hypot(w, h) || 1;
      var n = { x: (-ax.u.x * h + ax.v.x * w) / length, y: (-ax.u.y * h + ax.v.y * w) / length };
      if (n.y < 0) { n = { x: -n.x, y: -n.y }; }
      sides = [{ d: n, edge: 0 }, { d: { x: -n.x, y: -n.y }, edge: 0 }];
    } else {
      sides = [{ d: ax.v, edge: h / 2 }, { d: { x: -ax.v.x, y: -ax.v.y }, edge: h / 2 }, { d: ax.u, edge: w / 2 }, { d: { x: -ax.u.x, y: -ax.u.y }, edge: w / 2 }];
    }
    var spot = function (side, far) { return { x: D.round(ax.centre.x + side.d.x * (side.edge + far), 2), y: D.round(ax.centre.y + side.d.y * (side.edge + far), 2) }; };
    if (!gesture) {
      rotateAt = 0;
      var least = Infinity;
      sides.forEach(function (side, i) {
        var cost = rotateCost(spot(side, gap), b, chain);
        if (cost < least) { least = cost; rotateAt = i; }
      });
    }
    var chosen = sides[rotateAt] || sides[0];
    var anchor = spot(chosen, 0);
    var at = spot(chosen, gap);
    layer.appendChild(D.svg('line', { class: 'dt-ov-stem', x1: anchor.x, y1: anchor.y, x2: at.x, y2: at.y }));
    layer.appendChild(D.svg('circle', { class: 'dt-handle__halo', cx: at.x, cy: at.y, r: 12 }));
    layer.appendChild(D.svg('circle', { class: 'dt-handle is-rotate', cx: at.x, cy: at.y, r: 10 }));
    layer.appendChild(glyphAt('rotate-cw', at, 12));
    layer.appendChild(D.svg('circle', { class: 'dt-handle__hit dt-cursor-rotate', 'data-handle': 'rot', cx: at.x, cy: at.y, r: (coarse.matches ? 22 : 11) + 4 }));
  }

  /** How much of a rotate handle at this place (overlay pixels) would cover something else that can be clicked (locked things weigh less); what the element lies on is the ground and does not count. */
  function rotateCost(at, b, chain) {
    var see = visibleArea();
    if (at.x < see.x1 + 14 || at.y < see.y1 + 14 || at.x > see.x2 - 14 || at.y > see.y2 - 14) { return 100; }
    var k = app.scale();
    var centre = D.toWorld(chain, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    return [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]].reduce(function (sum, d) {
      var h = hitDeep({ x: (at.x + d[0]) / k, y: (at.y + d[1]) / k });
      var node = h ? pick(h, false) : null;
      if (!node || app.isSelected(node.id) || isBackground(node)) { return sum; }
      var l = D.toLocal(node, D.toFrame(nodeChain(node.id), centre));
      var ground = Math.abs(l.x) + b.w / 2 <= node.w / 2 && Math.abs(l.y) + b.h / 2 <= node.h / 2;
      return ground ? sum : sum + (isFixed(node.id) ? 0.5 : 1);
    }, 0);
  }

  // ================================================================================================ snapping

  function snapThreshold() { return (coarse.matches ? 10 : 6) / app.scale(); }

  /** The box that lines up with others: of a text the block of its words (its box is often much wider), of everything else the box around it. */
  function snapBox(e) {
    var full = D.aabb(e);
    if (e.type !== 'text' || e.rotation || e.curve) { return full; }
    var layout = drawnLayout(e);
    var width = layout.width + layout.indent;
    if (!(layout.width > 0)) { return full; }
    var mirror = function (part, on) { return on ? 1 - part : part; };
    var h = Math.min(layout.height, e.h);
    return {
      x: e.x + (e.w - width) * mirror(e.align === 'center' ? 0.5 : (e.align === 'right' ? 1 : 0), e.flipX), w: width,
      y: e.y + (e.h - h) * mirror(e.valign === 'middle' ? 0.5 : (e.valign === 'bottom' ? 1 : 0), e.flipY), h: h,
    };
  }

  /** Nobody lines up with what he can hardly see: pale decoration, specks. (What is locked counts: a panel or a frame is what the rest is lined up with.) */
  function isSnapTarget(e, b) { return !e.hidden && gMap.has(e.id) && e.opacity > 0.3 && Math.max(b.w, b.h) * app.scale() >= 6; }

  /**
   * Lines of the page and of the other nodes of the list that a moving box can snap to, plus their boxes (for equal spacing). An edge beside the page is none, nor is the middle of what the page
   * cuts off. A line says what it is for: edges line up with edges and middles with middles (`mid`), the middle of the page takes both (`any`).
   */
  function snapCandidates(excludeIds, list, chain) {
    if (D.chainRotated(chain)) { return { xs: [], ys: [], boxes: [] }; }
    var doc = app.doc;
    var xs = [{ pos: 0, from: 0, to: doc.height }, { pos: doc.width / 2, any: true, from: 0, to: doc.height }, { pos: doc.width, from: 0, to: doc.height }];
    var ys = [{ pos: 0, from: 0, to: doc.width }, { pos: doc.height / 2, any: true, from: 0, to: doc.width }, { pos: doc.height, from: 0, to: doc.width }];
    var boxes = [];
    var lines = function (start, size, limit) {
      var ends = [start, start + size].filter(function (v) { return v >= -0.01 && v <= limit + 0.01; }).map(function (v) { return { pos: v, mid: false }; });
      return ends.length === 2 ? ends.concat([{ pos: start + size / 2, mid: true }]) : ends;
    };
    list.forEach(function (e) {
      if (excludeIds.indexOf(e.id) >= 0) { return; }
      var b = snapBox(e);
      if (!isSnapTarget(e, b) || b.x + b.w <= 0 || b.y + b.h <= 0 || b.x >= doc.width || b.y >= doc.height) { return; }
      boxes.push(b);
      lines(b.x, b.w, doc.width).forEach(function (l) { xs.push({ pos: l.pos, mid: l.mid, from: b.y, to: b.y + b.h }); });
      lines(b.y, b.h, doc.height).forEach(function (l) { ys.push({ pos: l.pos, mid: l.mid, from: b.x, to: b.x + b.w }); });
    });
    return { xs: xs, ys: ys, boxes: boxes };
  }

  function fits(c, isMid) { return c.any || !!c.mid === isMid; }

  /** The smallest shift that puts one of `lines` (an edge; or edge, middle, edge) onto a candidate of its kind (within the threshold), or null. */
  function bestShift(lines, cands, threshold) {
    var best = null;
    lines.forEach(function (line, i) {
      cands.forEach(function (c) {
        if (!fits(c, i === 1)) { return; }
        var d = c.pos - line;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) { best = d; }
      });
    });
    return best;
  }

  /** Guides for the lines of a box (after the shift) that coincide with a candidate. */
  function guidesFor(b, cands, axis) {
    var out = [];
    var lines = axis === 'x' ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h];
    var list = axis === 'x' ? cands.xs : cands.ys;
    var lo = axis === 'x' ? b.y : b.x;
    var hi = axis === 'x' ? b.y + b.h : b.x + b.w;
    var end = axis === 'x' ? app.doc.height : app.doc.width;     // a line beside the page leads nowhere
    lines.forEach(function (line, i) {
      list.forEach(function (c) {
        if (fits(c, i === 1) && Math.abs(c.pos - line) < 0.01) { out.push({ axis: axis, pos: c.pos, from: Math.max(0, Math.min(lo, c.from)), to: Math.min(end, Math.max(hi, c.to)) }); }
      });
    });
    return out;
  }

  /**
   * Equal spacing along one axis: where the moving box can sit so that its gaps to its neighbours are equal (between two nodes), or equal to a gap between two
   * other nodes (next to a pair). Returns { shift, items: [{from, to, at}] } (items = the equal gaps to mark) or null.
   */
  function spacingSnap(b, boxes, axis, threshold) {
    var horiz = axis === 'x';
    var lo = horiz ? 'x' : 'y';
    var len = horiz ? 'w' : 'h';
    var clo = horiz ? 'y' : 'x';
    var clen = horiz ? 'h' : 'w';
    var peers = boxes.filter(function (o) { return o[clo] < b[clo] + b[clen] && o[clo] + o[clen] > b[clo]; }).sort(function (p, q) { return p[lo] - q[lo]; });
    if (!peers.length) { return null; }
    var centre = b[lo] + b[len] / 2;
    var left = peers.filter(function (o) { return o[lo] + o[len] / 2 < centre; });
    var right = peers.filter(function (o) { return o[lo] + o[len] / 2 >= centre; });
    var cross = function (o) { var top = Math.max(o[clo], b[clo]); var bottom = Math.min(o[clo] + o[clen], b[clo] + b[clen]); return (top + bottom) / 2; };
    var best = null;
    var consider = function (shift, items) { if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift))) { best = { shift: shift, items: items }; } };
    var L = left.reduce(function (m, o) { return !m || o[lo] + o[len] > m[lo] + m[len] ? o : m; }, null);
    var R = right.reduce(function (m, o) { return !m || o[lo] < m[lo] ? o : m; }, null);
    if (L && R) {
      var target = (L[lo] + L[len] + R[lo] - b[len]) / 2;
      var gap = target - (L[lo] + L[len]);
      if (gap >= 0) {
        consider(target - b[lo], [{ from: L[lo] + L[len], to: target, at: cross(L) }, { from: target + b[len], to: R[lo], at: cross(R) }]);
      }
    }
    for (var i = 0; i + 1 < peers.length; i++) {
      var P = peers[i];
      var Q = peers[i + 1];
      var g = Q[lo] - (P[lo] + P[len]);
      if (g <= 0.01) { continue; }
      // next to the pair on the right: the moving box is right of Q
      if (centre >= Q[lo] + Q[len] / 2) {
        var t1 = Q[lo] + Q[len] + g;
        consider(t1 - b[lo], [{ from: P[lo] + P[len], to: Q[lo], at: cross(P) }, { from: Q[lo] + Q[len], to: t1, at: cross(Q) }]);
      }
      // next to the pair on the left: the moving box is left of P
      if (centre <= P[lo] + P[len] / 2) {
        var t2 = P[lo] - g - b[len];
        consider(t2 - b[lo], [{ from: t2 + b[len], to: P[lo], at: cross(P) }, { from: P[lo] + P[len], to: Q[lo], at: cross(Q) }]);
      }
    }
    return best;
  }

  function snappingOn(ev) { return app.snapping && !ev.altKey; }

  /** One digit after the comma. */
  function decimal(v) { return String(D.round(v, 1)).replace('.', DtText.point); }

  function distanceLabel(v) { return String(D.round(v, app.unit() === 'px' ? 0 : 1)).replace('.', DtText.point) + ' ' + D.unitLabel(app.unit()); }

  // ================================================================================================ gestures

  function pointerToDoc(ev) { return toDoc(ev.clientX, ev.clientY); }

  function capture(ev) { try { viewport.setPointerCapture(ev.pointerId); } catch (e) { /* the pointer is already gone */ } }

  function startPan(ev, tap, click) {
    gesture = { type: 'pan', pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false, tap: !!tap, click: click || null };
    viewport.classList.add('is-panning');
    capture(ev);
  }

  function frameOf(ev, chain) { return D.toFrame(chain, pointerToDoc(ev)); }

  function startMove(ev, hit, extendedSelection) {
    var ids = app.sel.filter(function (id) { return !isFixed(id); });
    if (!ids.length || !app.editable()) { return; }
    var chain = app.selectionChain();
    var first = app.locate(ids[0], false);
    var g = {
      type: 'move', pointerId: ev.pointerId, ids: ids, chain: chain, list: first.list, client0: { x: ev.clientX, y: ev.clientY }, tx: app.tx(), started: false,
      hit: hit, deferSingle: !extendedSelection && app.sel.length > 1, copy: ev.altKey, last: { x: ev.clientX, y: ev.clientY },
    };
    gesture = g;
    rebaseMove(g, ev.clientX, ev.clientY);
    capture(ev);
  }

  /** (Re)bases a move: the positions of the nodes now are the origin, the pointer position now is the start (after a render or after Alt made the copies). */
  function rebaseMove(g, clientX, clientY) {
    g.p0 = D.toFrame(g.chain, toDoc(clientX, clientY));
    g.orig = {};
    g.transforms = new Map();
    g.ids.forEach(function (id) {
      var e = app.element(id);
      if (!e) { return; }
      g.orig[id] = { x: e.x, y: e.y };
      var node = gMap.get(id);
      g.transforms.set(id, node ? node.getAttribute('transform') : null);
    });
    g.box0 = D.unionBox(g.ids.map(function (id) { return snapBox(app.element(id)); }));
    g.cands = snapCandidates(g.ids, g.list, g.chain);
  }

  function rebaseGesture() {
    if (!gesture || gesture.type !== 'move' || !gesture.started) { return; }
    rebaseMove(gesture, gesture.last.x, gesture.last.y);
  }

  function startHandle(ev, name) {
    var sel = app.selected().filter(function (e) { return !isFixed(e.id); });
    if (!sel.length || !app.editable()) { return; }
    var chain = app.selectionChain();
    if (name === 'rot') {
      var e = sel[0];
      var c = { x: e.x + e.w / 2, y: e.y + e.h / 2 };
      var p = frameOf(ev, chain);
      gesture = {
        type: 'rotate', pointerId: ev.pointerId, id: e.id, chain: chain, centre: c, angle0: Math.atan2(p.y - c.y, p.x - c.x), rotation0: e.rotation || 0,
        tx: app.tx(), started: false, client0: { x: ev.clientX, y: ev.clientY },
      };
      capture(ev);
      return;
    }
    var single = sel.length === 1 && app.sel.length === 1;
    var items = sel.map(D.clone);
    var corner = HANDLES[name].sx !== 0 && HANDLES[name].sy !== 0;
    var frame = single ? box(sel[0]) : (function () { var u = D.unionBox(sel.map(D.aabb)); u.rotation = 0; return u; })();
    var grabAt = frameOf(ev, chain);
    var handleAt = handlePoint(frame, name);
    var first = app.locate(sel[0].id, false);
    gesture = {
      type: 'resize', pointerId: ev.pointerId, handle: name, single: single, chain: chain, grab: { x: grabAt.x - handleAt.x, y: grabAt.y - handleAt.y }, items: items, frame: frame,
      isLine: single && sel[0].type === 'shape' && sel[0].shape === 'line',
      texts: corner ? textsOf(sel).map(textStart) : [],                                   // a corner makes the letters larger with their box ...
      column: !corner && single && sel[0].type === 'text' ? textStart(sel[0]) : null,     // ... a side only makes the column wider or narrower
      cands: snapCandidates(items.map(function (i) { return i.id; }), first.list, chain), tx: app.tx(), started: false, client0: { x: ev.clientX, y: ev.clientY },
    };
    capture(ev);
  }

  /** click = the locked ground under the pointer (startsMarquee): only a press without a drag selects it. */
  function startMarquee(ev, click) {
    var p = pointerToDoc(ev);
    gesture = {
      type: 'marquee', pointerId: ev.pointerId, p0: p, additive: ev.shiftKey || ev.ctrlKey || ev.metaKey, toggle: ev.shiftKey, base: app.sel.slice(), client0: { x: ev.clientX, y: ev.clientY },
      started: false, click: click || null,
    };
    capture(ev);
  }

  /** A press on the lock of a selected element: it unlocks when the finger leaves it there again. */
  function startUnlock(ev, id) {
    gesture = { type: 'unlock', pointerId: ev.pointerId, id: id, x: ev.clientX, y: ev.clientY };
    capture(ev);
  }

  function cancelLongPress() { if (longPress) { clearTimeout(longPress.timer); longPress = null; } }

  /** A finger that comes down as the primary one is the only finger on the screen: whatever is still noted lost its end somewhere (a menu, a dialog, the browser took it) and must not make a pinch out of it. */
  function forgetTouches() {
    if (gesture && touches.has(gesture.pointerId)) { endGesture({ pointerId: gesture.pointerId }, true); }
    touches.clear();
    pinch = null;
    cancelLongPress();
  }

  /** The finger that opened the menu still lies on it: its release would press the entry that came up under it. Clicks count again from the next press on (the keyboard, detail 0, always). */
  function ignoreRelease() { releaseIgnored = true; }
  function onAnyDown(ev) { if (ev.isPrimary) { releaseIgnored = false; } }
  function onAnyClick(ev) {
    if (!releaseIgnored || !ev.detail) { return; }
    ev.preventDefault();
    ev.stopPropagation();
  }

  function startLongPress(ev) {
    cancelLongPress();
    longPress = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
    longPress.timer = setTimeout(function () {
      var lp = longPress;
      longPress = null;
      if (!lp || touches.size > 1 || pinch) { return; }
      if (gesture && gesture.started) { return; }
      if (gesture && gesture.tx && gesture.tx.started()) { return; }
      var g = gesture;
      gesture = null;
      viewport.classList.remove('is-panning');
      try { viewport.releasePointerCapture(lp.id); } catch (e) { /* released */ }
      if (g && g.type === 'move' && g.ids) { /* nothing was changed yet */ }
      touches.delete(lp.id);   // from here on the finger belongs to the menu: its end may never reach the canvas
      ignoreRelease();
      openContextMenuAt(lp.x, lp.y, false, true);
    }, LONG_PRESS_MS);
  }

  function openContextMenuAt(clientX, clientY, deep, fromTouch) {
    if (fromTouch) { lastMenuAt = Date.now(); }
    var p = toDoc(clientX, clientY);
    var node = pick(hitDeep(p), deep);
    if (node && !app.isSelected(node.id)) { app.select([node.id]); }
    else if (!node && app.sel.length) { app.select([]); }
    app.emit('contextmenu', { x: clientX, y: clientY, node: node, point: p });
  }

  function onDown(ev) {
    if (!app.doc) { return; }
    if (modal) { if (modal.onDown) { modal.onDown(ev); } return; }
    if (textEdit && textEdit.el.contains(ev.target)) { return; }
    if (textEdit) { endTextEdit(true); }
    if (ev.target.closest && ev.target.closest('.dt-warnbar, .dt-canvas-tools')) { return; }
    if (document.activeElement && document.activeElement !== viewport && document.activeElement.blur && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { document.activeElement.blur(); }
    viewport.focus({ preventScroll: true });

    if (ev.pointerType === 'touch') {
      if (ev.isPrimary) { forgetTouches(); }
      touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (touches.size === 2) { cancelLongPress(); startPinch(); return; }
      if (touches.size > 2) { return; }
    }
    if (gesture || pinch) { return; }

    if (ev.button === 1 || (ev.button === 0 && spaceDown)) { ev.preventDefault(); startPan(ev, false); return; }
    if (ev.pointerType === 'mouse' && ev.button !== 0) { return; }

    var handle = ev.target.closest ? ev.target.closest('[data-handle]') : null;
    if (handle && app.editable()) {
      ev.preventDefault();
      if (handle.getAttribute('data-handle') === 'lock') { startUnlock(ev, handle.getAttribute('data-lock')); }
      else { startHandle(ev, handle.getAttribute('data-handle')); }
      return;
    }

    var p = pointerToDoc(ev);
    var deep = ev.ctrlKey || ev.metaKey;
    var extend = ev.shiftKey;
    var hit = pick(hitDeep(p), deep && !extend);
    var pinned = hit && isFixed(hit.id) ? hit : null;
    if (ev.pointerType === 'touch') { startLongPress(ev); }
    // A press on something that lies on top of what is selected: a drag takes along what is selected (a small star under the box of a headline could not be moved otherwise); a press without a
    // drag selects what lies on top, as always (deferSingle, endGesture).
    if (hit && !extend && !deep && !app.isSelected(hit.id) && !(pinned && isBackground(pinned)) && onSelected(p)) {
      startMove(ev, hit, false);
      if (gesture) { gesture.deferSingle = true; return; }
    }
    if (hit && !pinned) {
      if (extend) {
        var wasSelected = app.isSelected(hit.id);
        app.toggleSelect(hit.id);
        if (wasSelected) { return; }
      } else if (!app.isSelected(hit.id)) {
        app.select([hit.id]);
      }
      startMove(ev, hit, extend);
      if (!gesture) { gesture = { type: 'tap', pointerId: ev.pointerId, hit: hit }; capture(ev); }
      return;
    }
    if (ev.pointerType === 'touch') { startPan(ev, true, pinned); return; }
    if (pinned && !extend && !startsMarquee(pinned)) {
      app.select([pinned.id]);
      gesture = { type: 'tap', pointerId: ev.pointerId, hit: pinned };
      capture(ev);
      return;
    }
    startMarquee(ev, pinned);
  }

  /** The point lies in the frame of a selected element that can be moved (of a line: on the line). */
  function onSelected(p) {
    return app.selected().some(function (e) {
      if (isFixed(e.id)) { return false; }
      var at = D.toFrame(nodeChain(e.id), p);
      if (e.type === 'shape' && e.shape === 'line') { return hitDistance(e, at) <= pointTolerance(); }
      var l = D.toLocal(e, at);
      return Math.abs(l.x) <= e.w / 2 && Math.abs(l.y) <= e.h / 2;
    });
  }

  function moveGesture(ev) {
    var g = gesture;
    if (g.type === 'pan') {
      var dx = ev.clientX - g.x;
      var dy = ev.clientY - g.y;
      if (Math.abs(dx) + Math.abs(dy) > DRAG_SLOP) { g.moved = true; if (Math.abs(dx) + Math.abs(dy) > 8) { cancelLongPress(); } }
      viewport.scrollLeft = g.left - dx;
      viewport.scrollTop = g.top - dy;
      return;
    }
    if (g.type === 'unlock') { return; }
    if (g.type === 'tap') { if (longPress && Math.hypot(ev.clientX - longPress.x, ev.clientY - longPress.y) > 8) { cancelLongPress(); } return; }
    var dist = Math.hypot(ev.clientX - g.client0.x, ev.clientY - g.client0.y);
    if (!g.started && dist < DRAG_SLOP) { return; }
    if (!g.started && dist > 8) { cancelLongPress(); }
    if (!g.started) { g.started = true; cancelLongPress(); }
    var p = frameOf(ev, g.chain || []);
    if (g.type === 'move') { g.last = { x: ev.clientX, y: ev.clientY }; doMove(g, p, ev); }
    else if (g.type === 'resize') { doResize(g, p, ev); }
    else if (g.type === 'rotate') { doRotate(g, p, ev); }
    else if (g.type === 'marquee') { doMarquee(g, pointerToDoc(ev), ev); }
  }

  /** Alt + drag: the copies appear where the originals are and are dragged, the originals stay. */
  function makeCopiesForDrag(g) {
    g.copy = false;
    var sources = g.ids.map(function (id) { return app.element(id); }).filter(Boolean);
    var copies = D.cloneNodes(sources, D.idMaker(app.doc), 0, 0);
    g.tx.apply(function () { copies.forEach(function (c) { g.list.push(c); }); }, { render: 'now', structure: true, reason: 'duplicate' });
    g.ids = copies.map(function (c) { return c.id; });
    app.sel = g.ids.slice();
    app.emit('selection');
    rebaseMove(g, g.last.x, g.last.y);
  }

  function doMove(g, p, ev) {
    if (g.copy) { makeCopiesForDrag(g); }
    var dx = p.x - g.p0.x;
    var dy = p.y - g.p0.y;
    if (ev.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) { dy = 0; } else { dx = 0; } }
    guides = [];
    if (snappingOn(ev)) {
      var t = snapThreshold();
      var b = g.box0;
      var sx = bestShift([b.x + dx, b.x + dx + b.w / 2, b.x + dx + b.w], g.cands.xs, t);
      var sy = bestShift([b.y + dy, b.y + dy + b.h / 2, b.y + dy + b.h], g.cands.ys, t);
      var lockX = ev.shiftKey && dx === 0;
      var lockY = ev.shiftKey && dy === 0;
      if (sx !== null && !lockX) { dx += sx; }
      if (sy !== null && !lockY) { dy += sy; }
      var moved = { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
      // equal spacing where no edge or centre snapped
      var gapGuides = [];
      if (g.cands.boxes && g.cands.boxes.length) {
        if (sx === null && !lockX) {
          var spx = spacingSnap(moved, g.cands.boxes, 'x', t);
          if (spx) { dx += spx.shift; moved.x += spx.shift; spx.items.forEach(function (it) { gapGuides.push({ kind: 'gap', axis: 'x', from: it.from, to: it.to, at: it.at, label: distanceLabel(it.to - it.from) }); }); }
        }
        if (sy === null && !lockY) {
          var spy = spacingSnap(moved, g.cands.boxes, 'y', t);
          if (spy) { dy += spy.shift; moved.y += spy.shift; spy.items.forEach(function (it) { gapGuides.push({ kind: 'gap', axis: 'y', from: it.from, to: it.to, at: it.at, label: distanceLabel(it.to - it.from) }); }); }
        }
      }
      guides = guidesFor(moved, g.cands, 'x').concat(guidesFor(moved, g.cands, 'y'), gapGuides);
    }
    g.tx.apply(function () {
      g.ids.forEach(function (id) {
        var r = app.locate(id, false);
        if (!r) { return; }
        var ddx = g.orig[id].x + dx - r.el.x;
        var ddy = g.orig[id].y + dy - r.el.y;
        D.translate(r.el, ddx, ddy);
        var node = gMap.get(id);
        if (node) {
          var old = g.transforms.get(id);
          node.setAttribute('transform', 'translate(' + D.round(r.el.x - g.orig[id].x, 3) + ' ' + D.round(r.el.y - g.orig[id].y, 3) + ')' + (old ? ' ' + old : ''));
        }
      });
    }, { render: 'none', reason: 'move' });
    badge = null;
    drawOverlay();
  }

  /** The new box of one element or of a group for a handle drag (the element's own rotation is respected). */
  function resizedBox(e0, handle, p, keep, min, zeroOk) {
    var s = HANDLES[handle];
    var c0 = { x: e0.x + e0.w / 2, y: e0.y + e0.h / 2 };
    var q = D.toLocal(e0, p);
    var hw = e0.w / 2;
    var hh = e0.h / 2;
    var left = -hw;
    var right = hw;
    var top = -hh;
    var bottom = hh;
    if (s.sx > 0) { right = q.x; } else if (s.sx < 0) { left = q.x; }
    if (s.sy > 0) { bottom = q.y; } else if (s.sy < 0) { top = q.y; }
    var floor = zeroOk ? 0 : min;
    if (s.sx !== 0 && right - left < floor) { if (s.sx > 0) { right = left + floor; } else { left = right - floor; } }
    if (s.sy !== 0 && bottom - top < floor) { if (s.sy > 0) { bottom = top + floor; } else { top = bottom - floor; } }
    if (keep && e0.w > 0 && e0.h > 0) {
      var ratio = e0.w / e0.h;
      var nw = right - left;
      var nh = bottom - top;
      if (s.sx !== 0 && s.sy !== 0) {
        var f = Math.max(nw / e0.w, nh / e0.h);
        nw = e0.w * f;
        nh = e0.h * f;
      } else if (s.sx !== 0) { nh = nw / ratio; } else { nw = nh * ratio; }
      if (s.sx > 0) { right = left + nw; } else if (s.sx < 0) { left = right - nw; } else { left = -nw / 2; right = nw / 2; }
      if (s.sy > 0) { bottom = top + nh; } else if (s.sy < 0) { top = bottom - nh; } else { top = -nh / 2; bottom = nh / 2; }
    }
    var w = right - left;
    var h = bottom - top;
    var m = D.rotateVec({ x: (left + right) / 2, y: (top + bottom) / 2 }, e0.rotation || 0);
    return { x: c0.x + m.x - w / 2, y: c0.y + m.y - h / 2, w: w, h: h };
  }

  function doResize(g, p, ev) {
    var k = app.scale();
    var min = 2 / k;
    var handle = g.handle;
    var s = HANDLES[handle];
    p = { x: p.x - g.grab.x, y: p.y - g.grab.y };
    guides = [];
    var frame = g.frame;
    // snap the edge that moves (unrotated frames only)
    if (snappingOn(ev) && !(frame.rotation % 180)) {
      var t = snapThreshold();
      if (s.sx !== 0) {
        var shiftX = bestShift([p.x], g.cands.xs, t);
        if (shiftX !== null) { p = { x: p.x + shiftX, y: p.y }; }
      }
      if (s.sy !== 0) {
        var shiftY = bestShift([p.y], g.cands.ys, t);
        if (shiftY !== null) { p = { x: p.x, y: p.y + shiftY }; }
      }
    }
    // a corner keeps the proportions with Shift, and always for a picture, for several things and for whatever holds a text (as Canva does); a single shape stretches freely
    var corner = s.sx !== 0 && s.sy !== 0;
    var whole = !g.single || ['image', 'qr', 'icon', 'group'].indexOf(g.items[0].type) >= 0;
    var keepRatio = !g.column && (ev.shiftKey || g.texts.length > 0 || (corner && whole && !ev.altKey));
    var nb = resizedBox(frame, handle, p, keepRatio, g.column ? Math.min(frame.w, g.column.em) : min, g.isLine);
    if (g.isLine && g.single) { nb.h = Math.max(0, nb.h); nb.w = Math.max(0, nb.w); }
    var words = g.column ? columnBox(g.column, nb) : null;
    if (words) { nb = words.box; }
    var f = frame.w > 0 ? nb.w / frame.w : 1;
    if (g.texts.length) {
      // letters have a smallest and a largest size: the drag stops there
      var allowed = g.texts.reduce(function (v, t) { return D.clamp(v, 1 / t.orig.fontSize, 1000 / t.orig.fontSize); }, f);
      if (allowed !== f) { f = allowed; nb = scaledBox(frame, s, f); }
    }
    if (snappingOn(ev) && !(frame.rotation % 180)) {
      guides = guidesFor(nb, g.cands, 'x').filter(function () { return s.sx !== 0; }).concat(guidesFor(nb, g.cands, 'y').filter(function () { return s.sy !== 0; }));
    }
    g.tx.apply(function () {
      var fx = frame.w > 0 ? nb.w / frame.w : 1;
      var fy = frame.h > 0 ? nb.h / frame.h : 1;
      g.items.forEach(function (it) {
        var r = app.locate(it.id, false);
        if (!r) { return; }
        layBack(r.el, it);     // always from the start of the drag: else every frame would round what the one before it rounded
        if (g.single) { D.setBox(r.el, nb); if (words) { Object.assign(r.el, words.style); } return; }
        var w = it.w * fx;
        var h = it.h * fy;
        D.setBox(r.el, { x: nb.x + (it.x + it.w / 2 - frame.x) * fx - w / 2, y: nb.y + (it.y + it.h / 2 - frame.y) * fy - h / 2, w: w, h: h });
      });
      g.texts.forEach(function (t) { var r = app.locate(t.orig.id, false); if (r) { scaleText(r.el, t, f); } });
    }, { render: 'soon', reason: 'resize' });
    var centre = D.toWorld(g.chain, { x: nb.x + nb.w / 2, y: nb.y + nb.h / 2 });
    var bottomWorld = D.boxOfPoints(D.worldCorners({ x: nb.x, y: nb.y, w: nb.w, h: nb.h, rotation: frame.rotation || 0 }, g.chain));
    var size = decimal(nb.w) + ' × ' + decimal(nb.h) + ' ' + D.unitLabel(app.unit());
    if (g.single && g.texts.length === 1 && g.items[0].type === 'text') { size = decimal(drawnLayout(app.element(g.items[0].id)).fontSizePt) + ' pt'; }
    badge = { x: centre.x, y: bottomWorld.y + bottomWorld.h, text: size };
    drawOverlay();
  }

  /** Gives a node (and what is in it) back the place and the size it had when the gesture began. */
  function layBack(node, orig) {
    node.x = orig.x; node.y = orig.y; node.w = orig.w; node.h = orig.h;
    if (node.type === 'group') { node.children.forEach(function (c, i) { layBack(c, orig.children[i]); }); }
  }

  /** The frame times `f`, the corner opposite to the handle stays. */
  function scaledBox(frame, s, f) {
    var w = frame.w * f;
    var h = frame.h * f;
    var m = D.rotateVec({ x: s.sx * (w - frame.w) / 2, y: s.sy * (h - frame.h) / 2 }, frame.rotation || 0);
    return { x: frame.x + frame.w / 2 + m.x - w / 2, y: frame.y + frame.h / 2 + m.y - h / 2, w: w, h: h };
  }

  /** What a text looks like when somebody takes hold of it: its size, its lines and how much higher than its words the box is. */
  function textStart(e) {
    var layout = drawnLayout(e);
    var room = e.h - layout.height;
    return {
      orig: D.clone(e), lines: linesOf(layout), pt: layout.fontSizePt, em: layout.fontSize,
      // a box that only holds its words follows them, one that was made higher keeps its height; one that shrinks its text is a place with a height
      room: e.fit !== 'shrink' && room < layout.lineHeight * 0.4 ? Math.max(0, room) : null,
      full: room < -0.01,
    };
  }

  function linesOf(layout) { return layout.lines.map(function (l) { return l.text; }).join('\n'); }

  /**
   * A side of a text was dragged to the width of `nb`: the text wraps anew in the size it is seen in and the box takes the height that needs; its upper edge stays. Only the width changes, never the
   * letters: one that shrinks to its box keeps the seen size as its own, and when it was one line it breaks where the box gets too narrow for it. (On an arc there is no second line: there the letters give way.)
   */
  function columnBox(start, nb) {
    var e = start.orig;
    var style = { wrap: e.wrap, fontSize: e.fontSize, minFontSize: e.minFontSize };       // always all of them: the drag may come back to where it began
    var shrinks = e.fit === 'shrink' && !e.curve;
    if (e.curve || (!e.wrap && !shrinks)) { return { box: nb, style: style }; }
    var wide = { fit: 'none', fontSize: start.pt, width: nb.w };
    if (!e.wrap) {
      var line = drawnLayout(e, wide);
      style.wrap = line.width + line.indent > nb.w + 0.001;
      if (!style.wrap) { return { box: nb, style: Object.assign(style, D.text.hold(Object.assign({}, e, nb), start.pt)) }; }
    }
    var words = drawnLayout(e, Object.assign(wide, { wrap: true })).height;
    var h = D.round(start.room === null ? Math.max(e.h, Math.ceil(words * 100) / 100) : words + start.room, 2);
    var m = D.rotateVec({ x: 0, y: (h - nb.h) / 2 }, e.rotation || 0);
    var box = { x: nb.x + m.x, y: nb.y + nb.h / 2 + m.y - h / 2, w: nb.w, h: h };
    return { box: box, style: shrinks ? Object.assign(style, D.text.hold(Object.assign({}, e, box, style), start.pt)) : style };
  }

  /**
   * The letters of a text times `f` (its box has its new size already), with everything that is given in lengths. The size is a round number as long as the text breaks as before.
   */
  function scaleText(e, start, f) {
    var o = start.orig;
    var exact = o.fontSize * f;
    var digits = exact < 10 ? 2 : 1;
    var step = Math.pow(10, digits);
    var shrinks = o.fit === 'shrink';
    var sizes = [D.round(exact, digits), Math.floor(exact * step) / step, Math.floor(exact * 1000) / 1000].map(function (pt) { return D.clamp(pt, 1, 1000); });
    var tries = [];
    if (shrinks) {
      // the engine tries the sizes from the smallest one on in steps of a quarter point: the second try puts the size that is seen onto one of these steps
      var smallest = Math.max(0.5, o.minFontSize * f);
      var seen = Math.floor(start.pt * f * 1000) / 1000;
      tries = [[sizes[0], D.round(smallest, 2)], [sizes[0], seen - Math.floor(Math.max(0, seen - smallest) / 0.25) * 0.25]];
    } else { tries = sizes.map(function (pt) { return [pt, o.minFontSize]; }); }
    for (var i = 0; i < tries.length; i++) {
      e.fontSize = tries[i][0];
      e.minFontSize = D.round(Math.min(e.fontSize, tries[i][1]), 3);
      var layout = drawnLayout(e);
      if (linesOf(layout) === start.lines && (start.full || layout.height <= e.h + 0.01)) { break; }
    }
    var times = function (v) { return D.round(v * f, 3); };
    if (o.outline) { e.outline = Object.assign({}, o.outline, { width: Math.min(100, times(o.outline.width)) }); }
    if (o.background) { e.background = Object.assign({}, o.background, { radius: times(o.background.radius), padding: times(o.background.padding) }); }
    if (o.shadow) { e.shadow = Object.assign({}, o.shadow, { blur: times(o.shadow.blur), x: times(o.shadow.x), y: times(o.shadow.y) }); }
  }

  function doRotate(g, p, ev) {
    var angle = Math.atan2(p.y - g.centre.y, p.x - g.centre.x);
    var rot = g.rotation0 + (angle - g.angle0) * 180 / Math.PI;
    if (ev.shiftKey) { rot = Math.round(rot / 15) * 15; }
    else {
      // a gentle pull to the right angles
      var nearest = Math.round(rot / 45) * 45;
      if (Math.abs(rot - nearest) < 2) { rot = nearest; }
    }
    rot = D.round(D.normAngle(rot), 1);
    g.tx.apply(function () {
      var r = app.locate(g.id, false);
      if (!r) { return; }
      r.el.rotation = rot;
      var node = gMap.get(g.id);
      if (node) { node.setAttribute('transform', D.svgTransform(r.el) || ''); }
    }, { render: 'none', reason: 'rotate' });
    var e2 = app.element(g.id);
    var wb = D.boxOfPoints(D.worldCorners(e2, g.chain));
    badge = { x: wb.x + wb.w / 2, y: wb.y + wb.h + 22 / app.scale(), text: rot + '°' };
    guides = [];
    drawOverlay();
  }

  function doMarquee(g, p) {
    var x1 = Math.min(g.p0.x, p.x);
    var y1 = Math.min(g.p0.y, p.y);
    var rect = { x: x1, y: y1, w: Math.abs(p.x - g.p0.x), h: Math.abs(p.y - g.p0.y) };
    var hits = app.elements().filter(function (e) {
      if (e.hidden || e.locked || !gMap.has(e.id)) { return false; }
      var b = D.aabb(e);
      return b.x < rect.x + rect.w && b.x + b.w > rect.x && b.y < rect.y + rect.h && b.y + b.h > rect.y;
    }).map(function (e) { return e.id; });
    marquee = { rect: rect, hits: hits };
    drawOverlay();
  }

  function onMove(ev) {
    if (ev.pointerType === 'touch' && touches.has(ev.pointerId)) {
      touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pinch) { movePinch(); ev.preventDefault(); return; }
    }
    if (gesture && gesture.pointerId === ev.pointerId) { ev.preventDefault(); moveGesture(ev); return; }
    if (gesture || pinch || ev.pointerType !== 'mouse' || !app.doc || textEdit) { return; }
    // hover
    var overHandle = ev.target.closest && ev.target.closest('[data-handle]');
    var h = overHandle ? null : hitDeep(pointerToDoc(ev));
    var node = h ? pick(h, ev.ctrlKey || ev.metaKey) : null;
    var changed = (node ? node.id : null) !== (hover ? hover.node.id : null);
    hover = node ? { node: node } : null;
    if (changed) { drawOverlay(); }
    viewport.classList.toggle('is-over-element', !!node && app.editable() && (app.isSelected(node.id) ? !isFixed(node.id) : onSelected(pointerToDoc(ev))));
  }

  function endGesture(ev, cancelled) {
    var g = gesture;
    gesture = null;
    cancelLongPress();
    viewport.classList.remove('is-panning');
    try { viewport.releasePointerCapture(ev.pointerId); } catch (e) { /* released */ }
    if (!g) { return; }
    guides = [];
    badge = null;
    if (g.type === 'pan') {
      if (g.tap && !g.moved && !cancelled) { app.select(g.click ? [g.click.id] : []); if (g.click) { tapped(ev, g.click); } }
    } else if (g.type === 'unlock') {
      if (!cancelled && Math.hypot(ev.clientX - g.x, ev.clientY - g.y) < 22 && app.has(g.id)) { app.toggleLock([g.id]); }
    } else if (g.type === 'move' || g.type === 'resize' || g.type === 'rotate') {
      if (g.started && g.tx.started()) { render(); }
      else if (g.type === 'move' && g.deferSingle && !cancelled && g.hit) { app.select([g.hit.id]); }
      if (g.type === 'move' && !g.started && !cancelled && g.hit) { tapped(ev, g.hit); }
    } else if (g.type === 'tap') {
      if (!cancelled && g.hit) { tapped(ev, g.hit); }
    } else if (g.type === 'marquee') {
      if (!cancelled) {
        if (g.started && marquee) { app.select(g.additive ? g.base.concat(marquee.hits) : marquee.hits); }
        else if (g.click) { if (g.toggle) { app.toggleSelect(g.click.id); } else { app.select([g.click.id]); } }
        else if (!g.additive) { app.select([]); }
      }
      marquee = null;
    }
    drawOverlay();
  }

  /** A press without a drag on a node: a second tap within 350 ms edits it (touch and pen; the mouse has dblclick). */
  function tapped(ev, hit) {
    if (ev.pointerType === 'mouse') { return; }
    if (Date.now() - lastMenuAt < 900) { return; }
    var now = Date.now();
    if (lastTap && lastTap.id === hit.id && now - lastTap.at < 350) {
      lastTap = null;
      editNode(hit, pointerToDoc(ev));
      return;
    }
    lastTap = { id: hit.id, at: now };
  }

  /** Double click / double tap: text is edited (also in a group), a group lets you select the child under the pointer, an image goes to crop mode (hook for the crop UI). */
  function editNode(hit, p) {
    if (!app.editable()) { return; }
    if (isFixed(hit.id) && !(hit.type === 'image' && !hit.source)) {   // an empty picture frame may be filled all the same
      if (!isBackground(hit)) { D.toast(say('Gesperrt. Klicke auf das Schloss, um das Element zu ändern.')); }
      return;
    }
    if (hit.type === 'text') { startTextEdit(hit.id, { at: p }); return; }
    if (hit.type === 'group') {
      var h = hitDeep(p);
      if (h) {
        var child = pick({ node: h.node, chain: h.chain }, true);
        app.select([child.id]);
        if (child.type === 'text' && !isFixed(child.id)) { startTextEdit(child.id, { at: p }); }     // who double clicks words wants to write, and letters typed without the field are shortcuts
      }
      return;
    }
    if (hit.type === 'image' || hit.type === 'imageStrip') { app.emit('node:dblclick', { node: hit, point: p }); }
  }

  function onUp(ev) {
    if (ev.pointerType === 'touch') {
      touches.delete(ev.pointerId);
      cancelLongPress();
      if (pinch) { if (touches.size < 2) { pinch = null; } return; }
    }
    if (gesture && gesture.pointerId === ev.pointerId) { endGesture(ev, false); }
  }

  function onCancel(ev) {
    if (ev.pointerType === 'touch') { touches.delete(ev.pointerId); cancelLongPress(); if (pinch && touches.size < 2) { pinch = null; } }
    if (gesture && gesture.pointerId === ev.pointerId) { endGesture(ev, true); }
  }

  // ---- pinch (two fingers: zoom and pan)
  function pinchState() {
    var pts = Array.from(touches.values());
    return { d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1, mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } };
  }

  /** A finger on something that floats above the canvas (the small bar at the element). Alone it presses that; together with a second finger it pinches like any other, or the browser would zoom the whole page. */
  function onFinger(ev) {
    if (ev.pointerType !== 'touch' || !app.doc) { return; }
    if (ev.type !== 'pointerdown') { if (pinch) { onMove(ev); } else if (touches.has(ev.pointerId)) { touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); } return; }
    if (ev.isPrimary) { forgetTouches(); }
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (touches.size === 2) { cancelLongPress(); startPinch(); }
  }

  function startPinch() {
    if (gesture) { var g = gesture; gesture = null; if (g.tx && g.tx.started()) { render(); } marquee = null; guides = []; }
    var s = pinchState();
    pinch = { d0: s.d, zoom0: app.zoom, mid: s.mid };
    drawOverlay();
  }

  function movePinch() {
    if (touches.size < 2) { return; }
    var s = pinchState();
    var target = D.clamp(pinch.zoom0 * s.d / pinch.d0, MIN_ZOOM, MAX_ZOOM);
    var panX = s.mid.x - pinch.mid.x;
    var panY = s.mid.y - pinch.mid.y;
    setZoom(target, pinch.mid, false);
    viewport.scrollLeft -= panX;
    viewport.scrollTop -= panY;
    pinch.mid = s.mid;
  }

  function onWheel(ev) {
    if (!ev.ctrlKey && !ev.metaKey) { return; }
    ev.preventDefault();
    var factor = Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0018));
    zoomBy(factor, { x: ev.clientX, y: ev.clientY });
  }

  function onDblClick(ev) {
    if (!app.doc || modal || !app.editable() || ev.target.closest('.dt-canvas-tools, .dt-textedit')) { return; }      // in the text field a double click marks a word
    var node = pick(hitDeep(pointerToDoc(ev)), false);
    if (node) { editNode(node, pointerToDoc(ev)); }
  }

  function onContextMenu(ev) {
    if (!app.doc) { return; }
    ev.preventDefault();
    if (modal || (gesture && gesture.started)) { return; }
    if (Date.now() - lastMenuAt < 800) { return; }
    if (ev.target.closest && ev.target.closest('.dt-canvas-tools, .dt-textedit')) { return; }
    openContextMenuAt(ev.clientX, ev.clientY, ev.ctrlKey || ev.metaKey);
  }

  // ================================================================================================ inline text editing

  function cssFont(family) { return "'" + String(family || 'sans-serif').replace(/[\u0000-\u001f"'\\;{}<>,]/g, ' ').trim() + "', sans-serif"; }

  /** A text laid out the way the engine draws it: the size that "shrink" gives it, the list, the placeholders; `over` = asked differently (designer.text.js). */
  function drawnLayout(e, over) { return D.text.layout(e, over); }

  /** The patch for a text that got other words ({ text, spans } of the text field): its box grows with them. */
  function wordsPatch(e, words) { return D.text.patch(e, { text: words.text, spans: words.spans }); }

  function sameWords(e, words) {
    return words.text === e.text && JSON.stringify(window.DtEngine.normalizeSpans(words.spans, words.text, e)) === JSON.stringify(e.spans || []);
  }

  /** What a placeholder shows in the text field: its value as it is drawn, and its label for the time it has none. */
  function chipOf(key) {
    var values = textEdit.values = textEdit.values || app.computeValues();
    var lower = D.lower(key);
    var known = Object.keys(values).find(function (k) { return D.lower(k) === lower; });
    var value = known === undefined ? '' : window.DtEngine.formatValue(D.fieldByKey(app.doc, key), values[known], app.doc.locale);
    return { text: /\S/.test(value) ? value : '', label: D.fieldLabel(key) };
  }

  /** The text field lies exactly over the element: box, size, line breaks and marks as the engine draws them. */
  function placeTextEdit() {
    if (!textEdit) { return; }
    var r = app.locate(textEdit.id, false);
    if (!r) { endTextEdit(false); return; }
    var k = app.scale();
    var field = textEdit.field;
    var words = field.words();
    var sample = textEdit.sample;
    // the box, the line breaks and the size it will have when the field closes: people see while they type how it grows (a sample is in the document at once)
    var e = sample || sameWords(r.el, words) ? r.el : Object.assign({}, r.el, wordsPatch(r.el, words));
    // the size is that of the words as they are drawn, the height of the field comes from what it shows (a field without a value shows its label)
    var values = Object.assign({}, textEdit.values = textEdit.values || app.computeValues());
    var size = D.text.sizeOf(e, values);
    if (sample) { values[sample.key] = words.text; }
    else { D.tokensOf(e.text).forEach(function (key) { var c = chipOf(key); if (!c.text) { Object.keys(values).forEach(function (v) { if (D.lower(v) === D.lower(key)) { delete values[v]; } }); values[key] = c.label; } }); }
    var layout = D.text.layout(Object.assign({}, e, { curve: 0 }), { fit: 'none', fontSize: size }, values);
    var look = e;
    if (sample && e.spans && e.spans[0].start === 0) {      // the whole value looks like the first letter of its placeholder
      var s = e.spans[0];
      look = Object.assign({}, e, { fontWeight: s.weight || e.fontWeight, color: s.color || e.color });
      ['italic', 'underline', 'strike'].forEach(function (key) { if (s[key] !== undefined) { look[key] = s[key]; } });
    }
    var padTop = 0;
    if (e.h > 0 && e.valign === 'middle') { padTop = Math.max(0, (e.h - layout.height) / 2); }
    else if (e.h > 0 && e.valign === 'bottom') { padTop = Math.max(0, e.h - layout.height); }
    var height = Math.max(e.h, layout.height);
    // the marks of a list stand left of the longest line
    var mark = e.align === 'left' ? 0 : (e.w - layout.indent - layout.width) / (e.align === 'center' ? 2 : 1);
    // the box on the page: unrotated around the world centre of the element, turned by the rotation of the element and of its groups
    var centre = D.toWorld(r.chain, { x: e.x + e.w / 2, y: e.y + e.h / 2 });
    var rotation = (e.rotation || 0) + r.chain.reduce(function (sum, g) { return sum + (g.rotation || 0); }, 0);
    var el = textEdit.el;
    var set = function (p, v) { el.style.setProperty(p, v); };
    var px = function (v) { return D.round(v * k, 2) + 'px'; };
    set('left', px(centre.x - e.w / 2));
    set('top', px(centre.y - e.h / 2));
    set('width', px(e.w));
    set('height', px(height));
    set('padding-top', px(padTop));
    set('padding-left', px(layout.indent));
    set('transform', rotation ? 'rotate(' + D.round(rotation, 3) + 'deg)' : 'none');
    set('transform-origin', '50% ' + D.round((e.h > 0 ? e.h : layout.height) / height * 50, 2) + '%');
    set('font-family', cssFont(e.fontFamily));
    set('font-size', D.round(layout.fontSize * k, 3) + 'px');
    set('font-weight', String(look.fontWeight));
    set('font-style', look.italic ? 'italic' : 'normal');
    set('line-height', String(e.lineHeight));
    set('letter-spacing', e.letterSpacing ? e.letterSpacing + 'em' : 'normal');
    set('--dt-te-spacing', (e.letterSpacing || 0) + 'em');
    set('--dt-te-mark', px(mark));
    set('--dt-te-base', px(layout.baselineOffset));
    set('text-align', e.align);
    set('text-transform', e.uppercase ? 'uppercase' : 'none');
    set('color', look.color);
    // white letters on white paper are seen by their outline only
    var outline = e.outline && e.outline.width > 0 ? e.outline : null;
    set('caret-color', outline ? outline.color : look.color);
    set('-webkit-text-stroke', outline ? px(2 * outline.width * layout.fontSize / layout.fontSizePt) + ' ' + outline.color : '0');
    el.classList.toggle('is-nowrap', !e.wrap || !!e.curve);
    ['bullet', 'number'].forEach(function (kind) { el.classList.toggle('is-' + kind, e.list === kind && !e.curve); });
    ['center', 'right'].forEach(function (side) { el.classList.toggle('is-' + side, e.align === side); });
    field.look(look);
  }

  /** The height the text of an element needs with some properties overridden (for a change of the font, size, spacing ... that must keep the text inside its box). */
  function neededTextHeight(e, overrides) {
    return D.round(drawnLayout(D.text.applied(e, overrides || {}), { fit: 'none' }).height, 2);
  }

  /** Completes a patch of a text element with the box the new style or the new words need (a box never shrinks by itself): D.text.patch. */
  function textPatch(e, patch) { return D.text.patch(e, patch); }

  /** The field whose value is all that a text shows ("{{Name}}" and nothing around it) and that can be typed here: no picture, and no value that comes from the data list. */
  function fieldBehind(e) {
    var keys = D.tokensOf(e.text);
    if (keys.length !== 1 || /\S/.test(e.text.replace(D.TOKEN_PATTERN, ''))) { return null; }
    var f = D.fieldByKey(app.doc, keys[0]);
    return f && f.type !== 'image' && !app.fromList(f.key) ? f : null;
  }

  /**
   * Opens the text field over a text. A text that is one field and nothing else: what is typed becomes the sample of the field, live in every text that shows it (`sample`, writeSample). Any other
   * text: its words with their styles, a field in it as a chip; they come into the document when the field closes. options: selectAll (default: all is marked, unless a field would be typed over),
   * at = the point of the page that was clicked.
   */
  function startTextEdit(id, options) {
    var o = options || {};
    var r = app.locate(id, false);
    if (!r || r.el.type !== 'text' || isFixed(id) || !app.editable()) { return; }
    if (textEdit) { endTextEdit(true); r = app.locate(id, false); if (!r) { return; } }
    app.select([id]);
    var edit = null;
    var field = D.textField({
      value: chipOf,
      change: function () { if (edit.sample) { writeSample(); } else { placeTextEdit(); } },
      range: function () { if (textEdit === edit) { app.emit('textrange'); } },
      command: function (which) { D.text.toggle([id], which); },
      enter: function () { endTextEdit(true); viewport.focus({ preventScroll: true }); },
    });
    edit = textEdit = app.editing = {
      id: id, el: field.el, field: field, sample: null, values: null, paused: false,
      /** Puts a placeholder where the caret is. Behind a sample it begins a text of several parts. */
      insert: function (token) {
        if (edit.sample) { leaveSample(edit); showWords(edit); placeTextEdit(); token = ' ' + token; }
        field.insert(token);
      },
      commit: function () { endTextEdit(true); },
      /** The document does not have the words of the field yet. */
      changed: function () { var e = app.element(id); return !!e && (edit.sample ? !/\S/.test(field.words().text) : !sameWords(e, field.words())); },
      words: function () { return edit.sample ? app.element(id) : field.words(); },
      /** The marked words, for D.text.toggle ... : null when nothing or everything is marked, and in a sample (its style is that of the whole text). */
      marked: function () {
        var part = edit.sample ? null : field.part();
        return part ? Object.assign({ e: app.element(id) }, field.words(), part) : null;
      },
      style: function (change, group, final) { field.style(change, group); if (final) { field.close(); } },
      /** The keys go back to the words (a popover closed). */
      focus: function () { edit.paused = false; field.focus(); },
      /** The field stays open without the keys: on a phone the keyboard would lie over the colours. */
      pause: function () { edit.paused = true; field.el.blur(); },
    };
    var f = fieldBehind(r.el);
    if (f) { edit.sample = { key: f.key, run: ++sampleRuns, sample: f.sample, type: f.type, base: null, steps: [] }; }
    showWords(edit);
    sheet.appendChild(field.el);
    var g = gMap.get(id);
    if (g) { g.setAttribute('display', 'none'); }
    placeTextEdit();
    field.el.addEventListener('keydown', onTextKey);
    field.el.addEventListener('blur', function (ev) {
      var next = ev.relatedTarget;
      if (next && next.closest && next.closest('[data-keep-edit]')) { return; }
      setTimeout(function () { if (textEdit === edit && !edit.paused && document.activeElement !== field.el) { endTextEdit(true); } }, 0);
    });
    document.addEventListener('pointerdown', onLeave, true);
    document.addEventListener('focusin', onLeave, true);
    field.focus();
    var chips = !edit.sample && D.tokensOf(r.el.text).length > 0;
    if (chips && o.at) { var c = toClient(o.at); field.caretAt(c.x, c.y); }
    else if (!chips && o.selectAll !== false) { field.select(0, field.words().text.length); }
    if (chips && D.tokensOf(r.el.text).some(app.fromList) && !/\S/.test(r.el.text.replace(D.TOKEN_PATTERN, ''))) { D.toast(say('Dieser Wert kommt aus der Datenliste.')); }
    drawOverlay();
    liftToolbar();
    app.emit('editing', true);
  }

  /**
   * A press or the keys go somewhere else: the field closes and its words are in the document before whatever was pressed runs (a page, a download, Entf). The blur of the field is not enough: it
   * stays open while the toolbar has the keys, and on a touch screen a button runs in the same moment. The canvas closes it by itself (onDown).
   */
  function onLeave(ev) {
    var at = ev.target;
    if (!textEdit || !at || !at.closest || at.closest('[data-keep-edit]') || (ev.type === 'pointerdown' ? viewport : textEdit.el).contains(at)) { return; }
    endTextEdit(true);
  }

  /** The words of the element (or the sample it shows) come into the text field. */
  function showWords(edit) {
    var e = app.element(edit.id);
    var s = edit.sample;
    edit.el.classList.toggle('is-sample', !!s);
    if (s) { edit.el.title = say('Beispiel für „{0}“', D.fieldLabel(s.key)); } else { edit.el.removeAttribute('title'); }
    edit.field.set(s ? { text: D.text.typedForm(D.fieldByKey(app.doc, s.key), chipOf(s.key).text, app.doc.locale) } : { text: e.text, spans: e.spans }, { plain: !!s, oneLine: !!s && /^(price|number)$/.test(s.type), max: s ? 2000 : 5000 });
  }

  function onTextKey(ev) {
    var mod = ev.ctrlKey || ev.metaKey;
    if (ev.isComposing) { ev.stopPropagation(); return; }
    if (ev.key === 'Escape' || (ev.key === 'Enter' && mod)) { ev.stopPropagation(); ev.preventDefault(); endTextEdit(true); viewport.focus({ preventScroll: true }); return; }
    // bold / italic / underline of the marked words while typing, like everywhere
    if (mod && !ev.shiftKey && !ev.altKey && /^[biu]$/i.test(ev.key)) {
      ev.preventDefault();
      ev.stopPropagation();
      app.emit('format', ev.key.toLowerCase());
      return;
    }
    if (mod && !ev.shiftKey && !ev.altKey && /^s$/i.test(ev.key)) { return; }   // Ctrl+S saves at once (the document handler)
    ev.stopPropagation();
  }

  var sampleRuns = 0;
  var writing = false;        // the document changes because of the text field, not by somebody else
  var BOX = ['x', 'y', 'w', 'h', 'wrap', 'fit', 'fontSize', 'minFontSize'];

  /**
   * What is typed over a sample goes into its field at once, so every text with that field follows; the box of this one grows, always from the box it had when the typing began. All of it is one undo
   * step. An empty value waits for the next letter (or for leaveSample).
   */
  function writeSample() {
    var s = textEdit.sample;
    var r = app.locate(textEdit.id, false);
    var typed = textEdit.field.words().text;
    if (!r || !D.fieldByKey(app.doc, s.key) || !/\S/.test(typed)) { placeTextEdit(); return; }
    if (!s.base) { s.base = { values: app.computeValues(), box: boxOf(r.el) }; }
    var value = D.text.typedValue(D.fieldByKey(app.doc, s.key), typed, app.doc.locale);
    var values = Object.assign({}, s.base.values);
    values[s.key] = value;
    var from = Object.assign({}, r.el, s.base.box);
    var box = Object.assign({}, s.base.box, boxOf(D.text.patch(from, { text: from.text }, values, s.base.values)));
    writing = true;
    app.edit(function (doc) {
      var f = D.fieldByKey(doc, s.key);
      f.sample = value;
      f.type = s.type === 'text' && /\n/.test(value) ? 'multiline' : s.type;
      Object.assign(app.element(textEdit.id), box);
    }, { steady: true, merge: 'sample:' + s.run, mergeMs: Infinity, render: 'soon', reason: 'field', keepRedo: textEdit.field.replaying() });
    writing = false;
    var now = app.element(textEdit.id);        // in a turned group the text was moved so that the group stands still: the box to start from goes along
    s.base.box.x += now.x - box.x;
    s.base.box.y += now.y - box.y;
    var step = app.undoStack[app.undoStack.length - 1];
    if (s.steps.indexOf(step) < 0) { s.steps.push(step); }      // another one after a button of the toolbar
    textEdit.field.carries(step);
  }

  function boxOf(e) { var b = {}; BOX.forEach(function (key) { if (e[key] !== undefined) { b[key] = e[key]; } }); return b; }

  /** The end of typing a sample: an empty one gets its old value back, a step that changed nothing is none, and the panels get to know the new value. */
  function leaveSample(edit) {
    var s = edit.sample;
    edit.sample = null;
    if (!/\S/.test(edit.field.words().text)) {
      if (s.steps.length) {
        app.edit(function (doc) {
          var f = D.fieldByKey(doc, s.key);
          if (f) { f.sample = s.sample; f.type = s.type; }
          if (s.base && app.has(edit.id)) { Object.assign(app.element(edit.id), s.base.box); }
        }, { steady: true, merge: 'sample:' + s.run, mergeMs: Infinity, reason: 'field' });
      }
      if (/\S/.test(s.sample)) { D.toast(say('Ein Text mit Feld bleibt stehen. Mit „Löschen“ entfernst du ihn.')); }
    }
    if (!s.steps.length) { return; }
    app.dropEmptySteps(s.steps);
    app.lastMerge = null;
    app.emit('doc', { reason: 'field', render: 'now', structure: true });
  }

  /** A text without a word would stay as an element nobody sees: it goes. One that held a field stays with it (the field fills it in every label), only the button deletes that. */
  function leaveEmpty(e) {
    if (D.tokensOf(e.text).length) { D.toast(say('Ein Text mit Feld bleibt stehen. Mit „Löschen“ entfernst du ihn.')); return; }
    if (!app.takeBackAdd(e.id)) { app.deleteIds([e.id]); }
  }

  function endTextEdit(commit) {
    if (!textEdit) { return; }
    var edit = textEdit;
    var words = edit.field.words();
    textEdit = null;
    app.editing = null;
    document.removeEventListener('pointerdown', onLeave, true);
    document.removeEventListener('focusin', onLeave, true);
    edit.field.destroy();
    var g = gMap.get(edit.id);
    if (g) { g.removeAttribute('display'); }
    var r = commit ? app.locate(edit.id, false) : null;
    if (r && edit.sample) { leaveSample(edit); }
    else if (r && !/\S/.test(words.text)) { leaveEmpty(r.el); }
    else if (r && !sameWords(r.el, words)) { app.setProps([edit.id], wordsPatch(r.el, words), { merge: false }); }   // the text and the larger box are one step
    drawOverlay();
    liftToolbar();
    app.emit('editing', false);
  }

  /** Takes the words of the open text field into the document and leaves the field open (Ctrl+S, a tab that is hidden). A field without a word waits: what becomes of it is decided when it closes. */
  function keepTextEdit() {
    var r = textEdit && !textEdit.sample ? app.locate(textEdit.id, false) : null;
    var words = r ? textEdit.field.words() : null;
    if (!r || !/\S/.test(words.text) || sameWords(r.el, words)) { return; }
    app.setProps([textEdit.id], wordsPatch(r.el, words), { merge: false });
    textEdit.field.carries(app.undoStack[app.undoStack.length - 1]);
  }

  function isTyping() { return !!textEdit && document.activeElement === textEdit.el; }

  /** On a phone the keyboard lies over the lower part of the page, and with it over the toolbar: while words are typed it moves up to the edge of the keyboard. */
  function liftToolbar() {
    var bar = document.getElementById('dt-ctx');
    var vv = window.visualViewport;
    if (!bar || !vv) { return; }
    var lifted = parseFloat(bar.style.getPropertyValue('--dt-lift')) || 0;
    var hidden = isTyping() && window.matchMedia('(max-width: 767px)').matches ? bar.getBoundingClientRect().bottom + lifted - (vv.offsetTop + vv.height) : 0;
    var lift = hidden > 40 ? Math.round(hidden) : 0;
    if (lift === lifted) { return; }
    bar.classList.toggle('is-lifted', lift > 0);
    bar.style.setProperty('--dt-lift', lift + 'px');
  }

  // ================================================================================================ images on the canvas

  function ratioOfAsset(asset) {
    if (asset.width > 0 && asset.height > 0) { return Promise.resolve(asset.width / asset.height); }
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1); };
      img.onerror = function () { resolve(1); };
      img.src = asset.url;
    });
  }

  /** Adds an image element for an asset: sized by its aspect ratio (at most 40 % of the page), centred on `at` (document units) or on the page. */
  function addAssetImage(asset, at, extra) {
    return ratioOfAsset(asset).then(function (ratio) {
      var doc = app.doc;
      var maxW = doc.width * 0.4;
      var maxH = doc.height * 0.4;
      var w = Math.min(maxW, maxH * ratio);
      var h = w / ratio;
      var cx = at ? at.x : doc.width / 2;
      var cy = at ? at.y : doc.height / 2;
      return app.addElement('image', Object.assign({ source: { asset: asset.key }, x: cx - w / 2, y: cy - h / 2, w: w, h: h, name: '' }, extra || {}));
    });
  }

  /** The slot of an image strip under a point of the page (equal slices of the strip). */
  function slotAt(strip, p, chain) {
    var n = Math.max(1, strip.items.length);
    var local = D.toLocal(strip, D.toFrame(chain || [], p));
    return D.clamp(Math.floor((local.x + strip.w / 2) / (strip.w / n)), 0, n - 1);
  }

  /** What is under a client point for a drop: an image/frame, a strip slot, or nothing (the page). */
  function dropTarget(clientX, clientY) {
    var p = toDoc(clientX, clientY);
    var h = hitDeep(p);
    if (h && isBackground(h.node, h.chain)) { h = null; }     // a picture dropped onto the page is a new one, not a new background
    if (h && h.node.type === 'image') { return { kind: 'image', node: h.node, point: p }; }
    if (h && h.node.type === 'imageStrip') { return { kind: 'slot', node: h.node, slot: slotAt(h.node, p, h.chain), point: p }; }
    var inside = p.x >= 0 && p.y >= 0 && p.x <= app.doc.width && p.y <= app.doc.height;
    return { kind: 'page', point: p, inside: inside };
  }

  /** Dropped (or clicked) asset: an image, frame or strip slot under the point gets the source, else a new image is added there. */
  function dropAsset(asset, clientX, clientY) {
    if (!app.editable()) { return Promise.resolve(null); }
    var t = dropTarget(clientX, clientY);
    if (t.kind === 'image') { app.setSource(t.node.id, { asset: asset.key }); app.select([t.node.id]); return Promise.resolve(t.node.id); }
    if (t.kind === 'slot') { app.setSource(t.node.id, { asset: asset.key }, t.slot); app.select([t.node.id]); return Promise.resolve(t.node.id); }
    return addAssetImage(asset, t.inside ? t.point : null);
  }

  // ================================================================================================ init

  function init(theApp, refs) {
    app = theApp;
    viewport = refs.viewport;
    stage = refs.stage;
    sheet = refs.sheet;
    page = refs.page;
    overlay = refs.overlay;

    viewport.addEventListener('pointerdown', onDown);
    viewport.addEventListener('pointermove', onMove);
    viewport.addEventListener('pointerup', onUp);
    viewport.addEventListener('pointercancel', onCancel);
    // a finger that came down on the canvas can end outside of it (a menu or a dialog opened over it and took the capture away)
    var outside = function (handler) { return function (ev) { if (!viewport.contains(ev.target)) { handler(ev); } }; };
    document.addEventListener('pointerup', outside(onUp), true);
    document.addEventListener('pointercancel', outside(onCancel), true);
    document.addEventListener('pointerdown', onAnyDown, true);
    document.addEventListener('click', onAnyClick, true);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    // the middle button pans: no autoscroll circle of the browser
    viewport.addEventListener('mousedown', function (ev) { if (ev.button === 1) { ev.preventDefault(); } });
    viewport.addEventListener('auxclick', function (ev) { if (ev.button === 1) { ev.preventDefault(); } });
    viewport.addEventListener('dblclick', onDblClick);
    viewport.addEventListener('pointerleave', function (ev) { if (ev.pointerType === 'mouse' && hover && !gesture) { hover = null; drawOverlay(); } });
    viewport.addEventListener('contextmenu', onContextMenu);

    app.on('doc', function (ev) {
      applySize();
      // a new page size or unit (resize, undo) refits the page as long as the zoom is on "Einpassen"
      var sig = app.doc.unit + app.doc.width + 'x' + app.doc.height;
      if (sig !== pageSignature) { pageSignature = sig; if (app.fitMode && ev.reason !== 'load') { fit(); } }
      if (ev.render === 'now') { render(); }
      else if (ev.render === 'soon') { renderSoon(); }
      else { drawOverlay(); }
      if (ev.structure || ev.render === 'now') { drawOverlay(); }
      if (textEdit) {
        textEdit.values = null;
        if (textEdit.sample && !writing) { textEdit.sample.base = null; }      // somebody else changed the text (a size, an undo): the next letter starts from there
      }
      placeTextEdit();
    });
    app.on('selection', function () { hover = null; drawOverlay(); });
    app.on('readonly', function () { drawOverlay(); });
    app.on('assets', function () { if (app.doc) { render(); } });
    app.on('preview', function () { if (textEdit) { textEdit.values = null; } render(); });
    app.on('fonts', function () { if (app.doc) { render(); } });

    if (window.ResizeObserver) {
      new ResizeObserver(function () {
        if (!app.doc) { return; }
        var size = viewport.clientWidth + 'x' + viewport.clientHeight;
        if (size === lastFitSize) { return; }
        lastFitSize = size;
        if (app.fitMode) { setZoom(fitZoom(), null, true); } else { drawOverlay(); }
      }).observe(viewport);
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden && app.doc) { drawOverlay(); } });
    if (window.visualViewport) { window.visualViewport.addEventListener('resize', liftToolbar); window.visualViewport.addEventListener('scroll', liftToolbar); }
  }

  /** Brings a node into view (layers panel click, warnings). */
  function reveal(id) {
    var r = app.locate(id, false);
    if (!r) { return; }
    var vr = viewport.getBoundingClientRect();
    var b = D.boxOfPoints(D.worldCorners(r.el, r.chain));
    var k = app.scale();
    var s = sheetRect();
    var left = s.left + b.x * k;
    var top = s.top + b.y * k;
    if (left < vr.left || left + b.w * k > vr.right) { viewport.scrollLeft += left + b.w * k / 2 - (vr.left + vr.width / 2); }
    if (top < vr.top || top + b.h * k > vr.bottom) { viewport.scrollTop += top + b.h * k / 2 - (vr.top + vr.height / 2); }
  }

  /** The client rectangle of a node (the toolbar and the popovers anchor to it). */
  function clientRectOf(id) {
    var r = app.locate(id, false);
    if (!r) { return null; }
    var b = D.boxOfPoints(D.worldCorners(r.el, r.chain));
    var s = sheetRect();
    var k = app.scale();
    return { left: s.left + b.x * k, top: s.top + b.y * k, width: b.w * k, height: b.h * k, right: s.left + (b.x + b.w) * k, bottom: s.top + (b.y + b.h) * k };
  }

  D.canvas = {
    init: init,
    render: render,
    applySize: applySize,
    drawOverlay: drawOverlay,
    fit: fit,
    fitZoom: fitZoom,
    setZoom: function (z, fitMode) { setZoom(z, null, !!fitMode); },
    zoomBy: zoomBy,
    stepZoom: stepZoom,
    startTextEdit: startTextEdit,
    endTextEdit: endTextEdit,
    textPatch: textPatch,
    neededTextHeight: neededTextHeight,
    isEditing: function () { return !!textEdit; },
    /** A drag, a text that is edited, or a mode (cropping, setting a pin): what belongs to the selection keeps out of the way. */
    onFinger: onFinger,
    isBusy: function () { return !!(gesture || pinch || textEdit || modal); },
    /** Resolves when no drawing is running or waiting (the browser checks wait for it). */
    whenIdle: function () { return renderPromise.then(function () { return renderBusy || renderQueued ? D.canvas.whenIdle() : undefined; }); },
    dropAsset: dropAsset,
    dropTarget: dropTarget,
    addAssetImage: addAssetImage,
    toDoc: toDoc,
    toClient: toClient,
    hitTest: hitTest,
    hitDeep: hitDeep,
    isFixed: isFixed,
    isBackground: isBackground,
    reveal: reveal,
    clientRectOf: clientRectOf,
    setSpace: function (down) { spaceDown = down; viewport.classList.toggle('is-space', down); },
    cancelGesture: function () { if (gesture) { var g = gesture; gesture = null; if (g.tx && g.tx.started()) { render(); } marquee = null; guides = []; badge = null; drawOverlay(); } },
    /**
     * Something is going on that nothing may cut off: a drag, or a text that is being typed (a save ends the text field, so the autosave waits; else the next letters would be shortcuts).
     * A field that was left for the toolbar stays open but does not count: else nothing would be saved as long as the person works there.
     */
    hasGesture: function () { return !!gesture || isTyping(); },
    isTyping: isTyping,
    keepTextEdit: keepTextEdit,
    /** A mode that owns the pointer (crop mode): m = { onDown(ev), hideOverlay } or null. While it is set the canvas draws no selection and starts no gesture. */
    setModal: function (m) { modal = m || null; if (modal) { hover = null; } drawOverlay(); },
    /** Opens the context menu event for a point (the keyboard: Shift+F10 / the menu key). */
    contextMenuAt: function (x, y) { openContextMenuAt(x, y, false); },
    pageElement: function () { return page; },
    /** The <g> the engine drew for a node, or null. */
    nodeElement: function (id) { return gMap.get(id) || null; },
  };
})();
