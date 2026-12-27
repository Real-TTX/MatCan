/* MatCan editor, part 2c: the field somebody writes a text in, on the canvas (D.textField). The words look there as they will look on the page: the styles of single words, a placeholder as a small chip
   with its value, the marks of a list. The words live in the state below (raw text, spans, marked range), the page only shows them: a key, a paste, a deletion, an undo is taken from the browser
   (beforeinput), done here and drawn. What cannot be taken from it (a keyboard that composes its letters, dictation) the browser does itself, and the words are read back. So a chip stays whole, the
   styles stay on their words and Strg+Z knows both, in every browser. designer.canvas.js puts the field over the element and takes the words into the document. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var RAW = 'application/x-matcan-text';      // the clipboard: words of this editor with their fields (others get what people see)
  var MAX_STEPS = 200;
  var STYLES = { fontWeight: 'weight', italic: 'italic', underline: 'underline', strike: 'strike', color: 'color' };   // property of the text -> of a span

  /**
   * o: value(key) -> { text, label } what a placeholder shows (label: when its value is empty), change() after the words or their styles changed, range() after the marked range or its style changed,
   * command(which) for "bold" ... from a key or the menu of the system, enter() when Enter is pressed in a field of one line.
   * Give it its words with set({ text, spans }, { plain, oneLine, max }) (plain: braces are letters, there are no fields and no styles of single words) and the element as it is drawn with look(e).
   */
  D.textField = function (o) {
    var app = D.app;
    var el = D.el('div', { class: 'dt-textedit', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': say('Text bearbeiten'), spellcheck: 'false' });
    var text = '';
    var spans = [];
    var anchor = 0;             // the marked range in the raw text; head = where the caret is
    var head = 0;
    var plain = false;
    var oneLine = false;
    var max = 5000;
    var own = null;             // the element as it is drawn now
    var rows = [];              // the lines the page shows: { from, to, node, runs: [{ from, to, shown, node, style, and for a field: key, word, empty, label }] }
    var chips = new WeakMap();  // element of a chip -> its run
    var composing = false;
    var covered = [];           // the fields that were marked when the keyboard began to compose
    var pressed = false;
    var sideways = false;       // the caret moves by an arrow key: it jumps over a chip
    var settling = 0;

    function start() { return Math.min(anchor, head); }
    function end() { return Math.max(anchor, head); }
    function active() { return document.activeElement === el; }

    // ============================================================================================== the words -> the page

    function styleAt(i) { return spans.find(function (s) { return s.start <= i && i < s.end; }) || null; }

    /** The lines, cut where a field stands and where a style begins or ends. */
    function cut() {
      var fields = [];
      if (!plain) { text.replace(D.TOKEN_PATTERN, function (all, key, at) { fields.push({ from: at, to: at + all.length, key: key, word: all }); return all; }); }
      var borders = [];
      spans.forEach(function (s) { borders.push(s.start, s.end); });
      var list = [];
      var row = { from: 0, runs: [] };
      var at = 0;
      while (at < text.length) {
        var f = fields[0];
        if (f && f.from === at) {
          var v = o.value(f.key);
          row.runs.push({ from: at, to: f.to, key: f.key, word: f.word, shown: v.text || v.label, empty: !v.text, label: v.label, style: styleAt(at) });
          fields.shift();
          at = f.to;
        } else if (text[at] === '\n') {
          row.to = at++;
          list.push(row);
          row = { from: at, runs: [] };
        } else {
          var line = text.indexOf('\n', at);
          var stop = Math.min(f ? f.from : text.length, line < 0 ? text.length : line);
          borders.forEach(function (b) { if (b > at && b < stop) { stop = b; } });
          row.runs.push({ from: at, to: stop, shown: text.slice(at, stop), style: styleAt(at) });
          at = stop;
        }
      }
      row.to = text.length;
      list.push(row);
      return list;
    }

    function setStyle(node, name, value) { if (value === undefined || value === '') { node.style.removeProperty(name); } else { node.style.setProperty(name, value); } }

    /** Draws the words; what is there already stays as it is (a node that is replaced loses the caret and the word a keyboard is composing). */
    function draw() {
      if (composing || !own) { return; }
      rows = cut();
      rows.forEach(function (row, i) {
        var p = el.childNodes[i];
        if (!p || !p.dtLine) { p = D.el('div', { class: 'dt-textedit__p' }); p.dtLine = true; el.insertBefore(p, el.childNodes[i] || null); }
        row.node = p;
        p.classList.toggle('is-item', own.list !== 'none' && row.runs.some(function (r) { return /\S/.test(r.shown); }));
        row.runs.forEach(function (run, j) {
          var n = p.childNodes[j];
          if (!n || !n.dtRun) { n = D.el('span'); n.dtRun = true; p.insertBefore(n, p.childNodes[j] || null); }
          if (n.childNodes.length !== 1 || n.firstChild.nodeType !== 3) { n.textContent = run.shown; }
          else if (n.firstChild.data !== run.shown) { n.firstChild.data = run.shown; }
          run.node = n.firstChild;
          var s = run.style || {};
          var line = function (kind) { return (s[kind] === undefined ? own[kind] : s[kind]); };
          setStyle(n, 'font-weight', s.weight && String(s.weight));
          setStyle(n, 'font-style', s.italic === undefined ? '' : (s.italic ? 'italic' : 'normal'));
          setStyle(n, 'color', s.color);
          setStyle(n, 'text-decoration-line', [line('underline') ? 'underline' : '', line('strike') ? 'line-through' : ''].join(' ').trim());
          if (run.key) { chips.set(n, run); n.className = 'dt-textedit__field' + (run.empty ? ' is-empty' : ''); n.title = say('Feld „{0}“', run.label); }
          else { chips.delete(n); n.removeAttribute('class'); n.removeAttribute('title'); }
        });
        while (p.childNodes.length > Math.max(1, row.runs.length)) { p.removeChild(p.lastChild); }
        if (!row.runs.length && (!p.firstChild || p.firstChild.nodeName !== 'BR')) { D.empty(p).appendChild(document.createElement('br')); }    // an empty line has a height, too
      });
      while (el.childNodes.length > rows.length) { el.removeChild(el.lastChild); }
    }

    /** Where a place of the raw text is on the page: at the end of the run before it, but never in a chip when there is a neighbour (a keyboard that composes writes where the caret stands). */
    function placeOf(at) {
      var row = rows.find(function (r) { return at <= r.to; }) || rows[rows.length - 1];
      if (!row.runs.length) { return { node: row.node, offset: 0 }; }
      var i = row.runs.findIndex(function (r) { return at <= r.to; });
      var run = row.runs[i < 0 ? row.runs.length - 1 : i];
      var next = row.runs[i + 1];
      if (at === run.to && run.key && next && !next.key) { return { node: next.node, offset: 0 }; }
      return { node: run.node, offset: run.key ? (at === run.from ? 0 : run.shown.length) : at - run.from };
    }

    /** Shows the marked range: the selection of the browser, or, while the toolbar has the keys, a colour behind the words. */
    function showMark() {
      if (composing || !rows.length) { return; }
      var a = placeOf(anchor);
      var h = placeOf(head);
      if (window.CSS && window.CSS.highlights && window.Highlight) {
        window.CSS.highlights.delete('dt-marked');
        if (!active() && anchor !== head) {
          var range = document.createRange();
          var back = head < anchor;
          range.setStart((back ? h : a).node, (back ? h : a).offset);
          range.setEnd((back ? a : h).node, (back ? a : h).offset);
          window.CSS.highlights.set('dt-marked', new window.Highlight(range));
        }
      }
      if (!active()) { return; }
      var s = window.getSelection();
      if (s.anchorNode !== a.node || s.anchorOffset !== a.offset || s.focusNode !== h.node || s.focusOffset !== h.offset) { s.setBaseAndExtent(a.node, a.offset, h.node, h.offset); }
    }

    // ============================================================================================== the page -> the words

    /**
     * Reads the raw text from the page, also when the browser changed it. With a place (node, offset) also where that is: { at, from, to, part }; from < to: inside a chip that spans [from, to),
     * `part` of the way through it.
     */
    function read(node, offset) {
      var raw = '';
      var spot = null;
      var mark = function (at, chip, part) { if (!spot) { spot = { at: at, from: chip ? chip[0] : at, to: chip ? chip[1] : at, part: part || 0 }; } };
      var chip = function (n, run) {
        if (covered.indexOf(run) >= 0) {       // the field was marked when a keyboard began to compose over it: what stands here now took its place
          if (node && n.contains(node)) { mark(raw.length + (node.nodeType === 3 ? offset : (offset > 0 ? n.textContent.length : 0))); }
          raw += n.textContent;
          return;
        }
        var word = run.word;        // not from `text`: letters that are being composed before it have moved it there already
        var now = n.textContent;
        var lead = now !== run.shown && now.indexOf(run.shown) !== 0 && now.slice(-run.shown.length) === run.shown ? now.length - run.shown.length : 0;    // letters composed at its edge landed in it
        var gone = now.length < run.shown.length;       // a keyboard took a letter away: the field goes
        var from = raw.length + lead;
        var to = from + (gone ? 0 : word.length);
        raw += now.slice(0, lead) + (gone ? '' : word) + (gone || (now.indexOf(run.shown) < 0) ? '' : now.slice(lead + run.shown.length));
        if (!node || !n.contains(node)) { return; }
        var i = node.nodeType === 3 ? offset : (offset > 0 ? now.length : 0);
        if (i <= lead) { mark(from - lead + i); } else if (i >= lead + run.shown.length) { mark(Math.min(raw.length, to + i - lead - run.shown.length)); } else { mark(i - lead < run.shown.length / 2 ? from : to, [from, to], (i - lead) / run.shown.length); }
      };
      var visit = function (n) {
        if (n.nodeType === 3) { if (n === node) { mark(raw.length + offset); } raw += n.data; return; }
        if (chips.has(n)) { chip(n, chips.get(n)); return; }
        if (n.nodeName === 'BR') { if (n.nextSibling && n.nextSibling.nodeName !== 'DIV') { raw += '\n'; } return; }
        Array.prototype.forEach.call(n.childNodes, function (c, i) {
          if (i > 0 && c.nodeName === 'DIV') { raw += '\n'; }
          if (n === node && i === offset) { mark(raw.length); }
          visit(c);
        });
        if (n === node) { mark(raw.length); }
      };
      visit(el);
      return { text: raw, spot: spot };
    }

    /** Takes the selection of the browser over. A chip is in it as a whole or not at all; `settle` = show that at once. */
    function sync(settle) {
      var s = window.getSelection();
      if (composing || !own || !s.rangeCount || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) { return; }
      var a = read(s.anchorNode, s.anchorOffset).spot;
      var h = s.isCollapsed ? a : read(s.focusNode, s.focusOffset).spot;
      if (!a || !h) { return; }
      var forward = a.from + a.part <= h.from + h.part;
      var over = function () { return head <= h.from ? h.to : h.from; };
      var nextHead = h.from === h.to ? h.at : (sideways ? over() : (s.isCollapsed ? h.at : (forward ? h.to : h.from)));
      var nextAnchor = s.isCollapsed ? nextHead : (a.from === a.to ? a.at : (forward ? a.from : a.to));
      var moved = nextHead !== head || nextAnchor !== anchor;
      anchor = nextAnchor;
      head = nextHead;
      if (settle) { showMark(); }
      if (moved) { o.range(); }
    }

    function onSelection() {
      if (composing || !active()) { return; }
      clearTimeout(settling);
      if (sideways) { sync(true); return; }
      sync(false);
      // the handles of a phone tell nothing when they are let go: the edge of a chip is taken when they rest
      if (!pressed) { settling = setTimeout(function () { if (!pressed && active()) { sync(true); } }, 300); }
    }

    // ============================================================================================== undo inside the field

    var past = [];
    var future = [];
    var last = null;            // what was done last: typing goes on in one step
    var made = new WeakSet();   // steps of the document that only carry the words of this field (a sample that follows, Strg+S)
    var edge = null;            // the last other step of the document when the words were changed last: a newer one was done after them, so it is undone before them
    var undoing = false;
    var replaying = false;      // the words come from a step of this field, not from the keys

    function topStep() {
      for (var i = app.undoStack.length - 1; i >= 0; i--) { if (!made.has(app.undoStack[i])) { return app.undoStack[i]; } }
      return null;
    }
    function snapshot(joined) { return { text: text, spans: spans, anchor: anchor, head: head, edge: edge, joined: !!joined }; }

    /** Keeps the words as they are now for Strg+Z. Changes of one `kind` that follow each other are one step. */
    function remember(kind, at) {
      var now = Date.now();
      var goesOn = kind && last && last.kind === kind && now - last.time < 1500 && (at === undefined || at === last.at) && topStep() === edge;
      if (!goesOn) {
        past.push(snapshot());
        if (past.length > MAX_STEPS) { past.shift(); }
      }
      edge = topStep();
      future = [];
      last = kind ? { kind: kind, time: now, at: at } : null;
    }

    function put(state) {
      text = state.text;
      spans = state.spans;
      anchor = state.anchor;
      head = state.head;
      last = null;
      replaying = true;
      done();
      replaying = false;
    }

    function undo() {
      sync();
      var step = topStep();
      if (step && step !== edge) {
        undoing = true;
        var ok = app.undoTo(step);
        undoing = false;
        if (ok) { future.push({ step: true }); }
        return;
      }
      var state = past.pop();
      if (!state) { return; }
      future.push(snapshot(state.joined));
      put(state);
      edge = state.edge;
      if (state.joined) { undo(); }
    }

    function redo() {
      var state = future.pop();
      if (!state) { return; }
      if (state.step) {
        undoing = true;
        app.redo();
        undoing = false;
        state = future[future.length - 1];
        if (!state || !state.joined) { return; }
        future.pop();
      }
      past.push(snapshot(state.joined));
      put(state);
      edge = topStep();
    }

    // ============================================================================================== changes

    function done() {
      draw();
      o.change();
      showMark();
      o.range();
    }

    /** No place inside a field: the nearer edge of it. */
    function outOf(at) {
      if (plain) { return at; }
      text.replace(D.TOKEN_PATTERN, function (all, key, from) { if (at > from && at < from + all.length) { at = at - from < all.length / 2 ? from : from + all.length; } return all; });
      return at;
    }

    function replace(from, to, words, kind) {
      var room = max - (text.length - (to - from));
      words = window.DtEngine.printable(String(words).replace(/\r\n?/g, '\n'));
      if (oneLine) { words = words.replace(/\n+/g, ' '); }
      if (words.length > room) { words = words.slice(0, Math.max(0, room)).replace(/[\ud800-\udbff]$/, ''); }
      if (from === to && !words) { return; }
      // a word (with the space before it) is a step of its own: Strg+Z takes the last one back, not everything
      var word = kind === 'type' && /^\s/.test(words) && /\S/.test(text.charAt(from - 1));
      remember(word ? null : kind, kind === 'delete' ? (last && last.at === from ? from : to) : from);
      text = text.slice(0, from) + words + text.slice(to);
      spans = D.text.splice(spans, from, to, words.length);
      anchor = head = from + words.length;
      if (last || word) { last = { kind: kind, time: Date.now(), at: head }; }
      anchor = head = outOf(head);
      done();
    }

    /** The part of the raw text a change is meant for, whole chips only; null when the browser does not say. */
    function target(ev) {
      var r = ev.getTargetRanges ? ev.getTargetRanges()[0] : null;
      if (!r || !el.contains(r.startContainer) || !el.contains(r.endContainer)) { return null; }
      var a = read(r.startContainer, r.startOffset).spot;
      var b = read(r.endContainer, r.endOffset).spot;
      if (!a || !b) { return null; }
      return r.collapsed ? { from: a.at, to: a.at } : { from: a.from, to: b.to };
    }

    /** One letter (or field) before or after a place. */
    function neighbour(at, forward) {
      var run = null;
      rows.forEach(function (row) { row.runs.forEach(function (r) { if (r.key && (forward ? r.from : r.to) === at) { run = r; } }); });
      if (run) { return { from: run.from, to: run.to }; }
      var rest = forward ? text.slice(at) : text.slice(0, at);
      var letters = window.Intl && Intl.Segmenter ? Array.from(new Intl.Segmenter().segment(forward ? rest.slice(0, 40) : rest.slice(-40)), function (x) { return x.segment; }) : Array.from(rest);
      var n = letters.length ? letters[forward ? 0 : letters.length - 1].length : 0;
      return forward ? { from: at, to: at + n } : { from: at - n, to: at };
    }

    var COMMANDS = { formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline', formatStrikeThrough: 'strike' };    // also the menu over marked words on an iPhone

    el.addEventListener('beforeinput', function (ev) {
      var type = ev.inputType || '';
      if (composing || ev.isComposing || !ev.cancelable || /Composition/.test(type)) { return; }     // read back in onInput
      var words = ev.data;
      if (type === 'insertParagraph' || type === 'insertLineBreak') { words = '\n'; }
      else if (type.indexOf('insert') === 0 && typeof words !== 'string') { words = ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : null; if (words === null) { return; } }
      ev.preventDefault();
      if (oneLine && words === '\n') { o.enter(); return; }
      if (type === 'historyUndo') { undo(); return; }
      if (type === 'historyRedo') { redo(); return; }
      if (COMMANDS[type]) { sync(); o.command(COMMANDS[type]); return; }
      if (type.indexOf('insert') !== 0 && type.indexOf('delete') !== 0) { return; }
      sync();
      var place = target(ev) || { from: start(), to: end() };
      if (type.indexOf('insert') === 0) { replace(place.from, place.to, words, type === 'insertText' ? 'type' : null); return; }
      if (place.from === place.to) { place = neighbour(place.from, /Forward$/.test(type)); }
      replace(place.from, place.to, '', /^deleteContent(Back|For)ward$/.test(type) ? 'delete' : null);
    });

    /** The browser has changed the words by itself. */
    function onInput() {
      var s = window.getSelection();
      var inside = s.rangeCount && el.contains(s.focusNode);
      var now = read(inside ? s.focusNode : null, inside ? s.focusOffset : 0);
      var next = window.DtEngine.printable(now.text.replace(/\r\n?/g, '\n')).slice(0, max);
      if (next !== text) {
        future = [];
        spans = D.text.rebase(spans, text, next) || [];
        text = next;
      }
      if (now.spot) { anchor = head = outOf(Math.min(now.spot.at, text.length)); }
      done();
    }
    el.addEventListener('input', onInput);
    el.addEventListener('compositionstart', function () {
      sync();
      remember(null);
      covered = [];
      if (anchor !== head) { rows.forEach(function (row) { row.runs.forEach(function (r) { if (r.key && r.from >= start() && r.to <= end()) { covered.push(r); } }); }); }
      composing = true;
    });
    el.addEventListener('compositionend', function () { composing = false; onInput(); covered = []; });
    // Windows marks the space behind a double clicked word, too: what is typed over it would stick to the next word
    el.addEventListener('dblclick', function () {
      sync();
      var at = markedWords();
      if (at.from !== start() || at.to !== end()) { anchor = at.from; head = at.to; showMark(); o.range(); }
    });

    el.addEventListener('keydown', function (ev) {
      if (ev.isComposing) { return; }
      sync(true);                 // where the key before this one has put the caret: the browser tells it later than a fast hand types
      sideways = /^(ArrowLeft|ArrowRight|Home|End)$/.test(ev.key);
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && /^[zy]$/i.test(ev.key)) {     // the browser has no step of its own: it never changed the words
        ev.preventDefault();
        if (ev.shiftKey || /y/i.test(ev.key)) { redo(); } else { undo(); }
      }
    }, true);
    el.addEventListener('pointerdown', function () { pressed = true; sideways = false; });
    function onUp() { if (pressed) { pressed = false; setTimeout(function () { if (active()) { sync(true); } }, 0); } }
    el.addEventListener('focus', showMark);
    el.addEventListener('blur', function () { setTimeout(showMark, 0); });
    el.addEventListener('dragstart', function (ev) { ev.preventDefault(); });       // marked words do not come off

    function onCopy(ev) {
      ev.stopPropagation();       // the shortcuts of the editor would cut the element: the letter the event came from is gone by then
      sync();
      if (!ev.clipboardData || anchor === head) { return; }
      ev.preventDefault();
      ev.clipboardData.setData('text/plain', shown(start(), end()));
      if (!plain) { ev.clipboardData.setData(RAW, text.slice(start(), end())); }
      if (ev.type === 'cut') { replace(start(), end(), '', null); }
    }
    el.addEventListener('copy', onCopy);
    el.addEventListener('cut', onCopy);
    el.addEventListener('paste', function (ev) {
      ev.stopPropagation();
      if (!ev.clipboardData) { return; }
      ev.preventDefault();
      sync();
      var words = (!plain && ev.clipboardData.getData(RAW)) || ev.clipboardData.getData('text/plain');
      if (words) { replace(start(), end(), words, null); }
    });

    /** The marked range without the space behind it: a double click takes that along on Windows, and a line under it would look like a mistake. */
    function markedWords() {
      var to = end() - (/\s*$/.exec(text.slice(start(), end()))[0].length);
      return to > start() ? { from: start(), to: to } : { from: start(), to: end() };
    }

    /** The words of a range as people see them. */
    function shown(from, to) {
      return rows.filter(function (r) { return r.to >= from && r.from <= to; }).map(function (row) {
        return row.runs.map(function (r) {
          if (r.to <= from || r.from >= to) { return ''; }
          return r.key ? (r.empty ? '' : r.shown) : text.slice(Math.max(from, r.from), Math.min(to, r.to));
        }).join('');
      }).join('\n');
    }

    document.addEventListener('selectionchange', onSelection);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);

    return {
      el: el,
      words: function () { return { text: text, spans: spans }; },
      /** Other words from the outside: nothing of what was typed before can be undone in the field. */
      set: function (words, mode) {
        text = words.text;
        spans = (words.spans || []).slice();
        plain = !!mode.plain;
        oneLine = !!mode.oneLine;
        max = mode.max;
        anchor = head = text.length;
        past = [];
        future = [];
        last = null;
        edge = topStep();
      },
      /**
       * The element as it is drawn now. When the whole text got another weight, colour ... that takes the place of what its words had (the rule of D.text.settleSpans), and one Strg+Z takes both back.
       */
      look: function (e) {
        var gone = own && !undoing ? Object.keys(STYLES).filter(function (k) { return own[k] !== e[k]; }) : [];
        own = Object.assign({}, e);      // the element itself changes under us
        var kept = gone.length ? window.DtEngine.normalizeSpans(spans.map(function (s) { var c = Object.assign({}, s); gone.forEach(function (k) { delete c[STYLES[k]]; }); return c; }), text, e) : spans;
        if (JSON.stringify(kept) !== JSON.stringify(spans)) {
          past.push(snapshot(true));
          future = [];
          last = null;
          spans = kept;
          edge = topStep();
        }
        draw();
        showMark();
      },
      /** The marked range when it is a part of the words, else null (nothing or everything is marked). */
      part: function () {
        sync();
        return anchor !== head && /\S/.test(text.slice(0, start()) + text.slice(end())) ? markedWords() : null;
      },
      /** Gives the marked words a style ({ weight, italic, underline, strike, color }). Calls with one `group` that follow each other are one step (a colour that is being dragged). */
      style: function (change, group) {
        sync();
        remember(group || null);
        var at = markedWords();
        spans = window.DtEngine.normalizeSpans(D.text.restyle(spans, at.from, at.to, change), text, own);
        done();
      },
      /** The next change of a style is a step of its own. */
      close: function () { last = null; },
      insert: function (words) { el.focus({ preventScroll: true }); sync(); replace(start(), end(), words, null); },
      select: function (from, to) { anchor = from; head = to; showMark(); o.range(); },
      /** The caret goes to the letter under a point of the window. */
      caretAt: function (x, y) {
        var at = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
        var r = !at && document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
        var node = at ? at.offsetNode : (r && r.startContainer);
        if (!node || !el.contains(node)) { return; }
        anchor = head = read(node, at ? at.offset : r.startOffset).spot.at;
        showMark();
        o.range();
      },
      range: function () { return { from: start(), to: end() }; },
      /** The keys go to the words, what was marked is marked again. Not when a press has put the caret somewhere already. */
      focus: function () { if (!active()) { el.focus({ preventScroll: true }); showMark(); } },
      undo: undo,
      redo: redo,
      /** This step of the document only carries the words of the field. */
      carries: function (step) { if (step) { made.add(step); } },
      /** The words that change right now are those of an earlier or later step of the field. */
      replaying: function () { return replaying; },
      destroy: function () {
        clearTimeout(settling);
        document.removeEventListener('selectionchange', onSelection);
        document.removeEventListener('pointerup', onUp, true);
        document.removeEventListener('pointercancel', onUp, true);
        if (window.CSS && window.CSS.highlights) { window.CSS.highlights.delete('dt-marked'); }
        if (el.parentNode) { el.parentNode.removeChild(el); }
      },
    };
  };
})();
