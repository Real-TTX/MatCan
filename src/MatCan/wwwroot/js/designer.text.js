/* MatCan editor, part 2b: what the text controls of the toolbar, the handles and the text field work with (D.text). Three things that belong together:
   - the size that is SEEN: a text with fit "shrink" is drawn smaller than its fontSize, so the size field, "+" and the badge of a drag all speak of the drawn size (sizeOf, setSize, hold);
   - the box follows its words (patch): whoever makes a text larger or longer gets a larger box, not smaller letters. It grows in width around its alignment up to the safe margin of the page, then the
     text wraps and the box grows downwards, then upwards. Only a page that has no more room makes the letters smaller;
   - the styles of single words (`spans`: offsets into the raw text): they follow the words when these change (rebase, replaceWords) and go when nobody says where they belong now (settleSpans). What
     the buttons for bold, italic ... and the text colour show and do (state, toggle, setColour): for the words that are marked in the open text field, else for whole texts. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var Engine = window.DtEngine;
  var STEP = 0.25;        // pt: the engine looks for the size of a text that shrinks on this grid, from minFontSize on
  var SMALLEST = 4;       // pt: below minFontSize only to keep words on the page, and never below this
  var SLACK = 1.002;      // a box that is exactly as wide as its words would shrink them where another browser measures a hair wider
  var OF_SPAN = { fontWeight: 'weight', italic: 'italic', underline: 'underline', strike: 'strike', color: 'color' };   // property of the text -> of a span

  // ================================================================================================ the size that is seen

  /** A text laid out as the engine draws it (its values filled in, its spans, "shrink"); `over` changes the question (fit, width, fontSize ... of DtEngine.layoutText), `values` = other values than those of the preview. */
  function layout(e, over, values) {
    return Engine.layoutText(Object.assign(Engine.textSpec(e, D.app.doc, values || D.app.computeValues()), over));
  }

  /** The size in pt a text is drawn in. */
  function sizeOf(e, values) { return layout(e, null, values).fontSizePt; }

  /** The properties that make a text (its box is right already) appear in `pt`: nothing when it does so by itself. */
  function hold(e, pt, values) {
    return Math.abs(sizeOf(e, values) - pt) < 0.01 ? {} : { fontSize: pt, minFontSize: Math.min(e.minFontSize, pt) };
  }

  var typing = null;      // the texts as they were before somebody began to type a size

  /**
   * Gives texts the size people see. The boxes grow as far as the page has room; when that is not enough the size stops there (and a sentence says so).
   * `pt`: one size for all of them, or a function (element) that gives each its own.
   * `mergeKey`: calls with the same key within a second are one undo step, and each of them starts from the box before the first one (typing 1-2-0 and a backspace leaves no box for 120).
   */
  function setSize(ids, pt, mergeKey) {
    var app = D.app;
    var wanted = function (e) { return D.clamp(D.round(typeof pt === 'function' ? pt(e) : pt, 2), 1, 1000); };
    var last = app.lastMerge;
    if (!typing || !mergeKey || typing.key !== mergeKey || !last || last.key !== mergeKey || Date.now() - last.at >= 1000) { typing = { key: mergeKey, texts: {} }; }
    var full = false;
    var changes = {};
    ids.map(app.element).filter(function (e) { return e && e.type === 'text'; }).forEach(function (e) {
      var from = typing.texts[e.id] = typing.texts[e.id] || { x: e.x, y: e.y, w: e.w, h: e.h, wrap: e.wrap, fit: e.fit, fontSize: e.fontSize, minFontSize: e.minFontSize };
      var start = Object.assign({}, e, from);
      var size = wanted(e);
      var p = Object.assign({}, from, patch(start, { fontSize: size, minFontSize: Math.min(from.minFontSize, size) }));
      full = full || sizeOf(applied(e, p)) < size - 0.01;
      if (Object.keys(p).some(function (k) { return p[k] !== e[k]; })) { changes[e.id] = p; }
    });
    if (full) { D.toast(say('Größer geht es nicht: Die Seite ist voll.')); }
    var some = Object.keys(changes);
    return some.length > 0 && app.setProps(some, function (e) { return changes[e.id]; }, { merge: mergeKey || false, mergeMs: 1000 });
  }

  // ================================================================================================ the box follows its words

  /** The part of the page a text may grow into: up to the safe margin (of the half of a card it stands on) or to where it reaches already. A text that hangs over the edge on purpose has no limits. */
  function areaFor(e, chain) {
    var doc = D.app.doc;
    var now = D.boxOfPoints(D.worldCorners(e, chain));
    var inside = function (p) { return now.x >= p.x - 0.5 && now.y >= p.y - 0.5 && now.x + now.w <= p.x + p.w + 0.5 && now.y + now.h <= p.y + p.h + 0.5; };
    var place = D.cardFold.panels().concat({ x: 0, y: 0, w: doc.width, h: doc.height }).find(inside);
    if (!place) { return null; }
    var m = D.cardFold.safeMargin(doc, place.w, place.h);
    return { x1: Math.min(place.x + m, now.x), y1: Math.min(place.y + m, now.y), x2: Math.max(place.x + place.w - m, now.x + now.w), y2: Math.max(place.y + place.h - m, now.y + now.h) };
  }

  /** How far each side of a box can go out until a corner of it meets the end of the area (the box may be turned, also by its groups). */
  function roomAround(box, chain, area) {
    if (!area) { return { left: Infinity, right: Infinity, up: Infinity, down: Infinity }; }
    var c = D.worldCorners(box, chain);
    var unit = D.worldCorners({ x: 0, y: 0, w: 1, h: 1, rotation: box.rotation }, chain);
    var way = function (from, to, a, b) {
      var free = function (p, axis, low, high) {
        var d = unit[to][axis] - unit[from][axis];
        return d > 1e-6 ? (high - p[axis]) / d : (d < -1e-6 ? (low - p[axis]) / d : Infinity);
      };
      return Math.max(0, Math.min(free(c[a], 'x', area.x1, area.x2), free(c[b], 'x', area.x1, area.x2), free(c[a], 'y', area.y1, area.y2), free(c[b], 'y', area.y1, area.y2)));
    };
    return { left: way(1, 0, 0, 3), right: way(0, 1, 1, 2), up: way(3, 0, 0, 1), down: way(0, 3, 2, 3) };
  }

  /** The box `e` with other lengths; `sx`, `sy`: which way it grows (1 = right / down, -1 = left / up, 0 = both ways), `lift` = how much of its new height goes against sy. */
  function boxFrom(e, w, h, sx, sy, lift) {
    var m = D.rotateVec({ x: sx * (w - e.w) / 2, y: sy * ((h - e.h) / 2 - lift) }, e.rotation || 0);
    return { x: D.round(e.x + e.w / 2 + m.x - w / 2, 2), y: D.round(e.y + e.h / 2 + m.y - h / 2, 2), w: w, h: h };
  }

  function up(v) { return Math.ceil(v * 100 - 1e-6) / 100; }

  /** A word that is wider than the box is cut into pieces by the engine: does that happen in this layout of `text`? */
  function torn(l, text) { return l.lines.some(function (line) { return !line.first && !/\s/.test(text.charAt(line.start - 1)); }); }

  /**
   * The box and the size for the text `next`, which was `old` before the change, when it shall be seen in `size` (`asked`: somebody chose that size, else it is the one it had). `widen`: the box may
   * become wider for it (else only for a word that does not fit), a text that has several lines in its column keeps its line breaks as long as there is room. Returns what must be changed besides.
   */
  function grow(old, next, size, asked, widen, values, oldValues) {
    var chain = D.app.locate(old.id, false).chain;
    var before = Engine.textSpec(old, D.app.doc, oldValues || D.app.computeValues());
    var spec = Engine.textSpec(next, D.app.doc, values);
    var arc = next.curve !== 0;
    var at = function (pt, width, over) { return Engine.layoutText(Object.assign({}, spec, { fit: 'none', fontSize: pt, width: width, wrap: false }, over)); };
    var phi = Math.max(Math.abs(next.curve), 0.1) * 0.02 * Math.PI;
    var tall = function (l) { return l.height + (arc ? l.width / phi * (1 - Math.cos(phi / 2)) : 0); };       // on an arc the line is higher by its bow
    var was = Engine.layoutText(before);
    var wasTorn = torn(was, before.text);
    var column = old.wrap && was.lines.some(function (l) { return !l.first; });
    var over = Math.max(0, tall(was) - old.h);     // letters that stand out of a flat box may go on doing so
    var fits = function (l) { return l.fontSizePt >= size - 0.01 && tall(l) <= old.h + over + 0.01 && (wasTorn || !torn(l, spec.text)) && (spec.wrap || l.width <= Math.max(old.w, was.width) + 0.01); };
    if (fits(Engine.layoutText(spec))) { return {}; }

    var area = areaFor(old, chain);
    var sides = roomAround(old, chain, area);
    var sx = arc ? 0 : ({ left: 1, right: -1 }[next.align] || 0) * (next.flipX ? -1 : 1);
    var sy = (next.valign === 'bottom' ? -1 : 1) * (next.flipY ? -1 : 1);        // the last line of a text that stands on the lower edge stays where it is
    var widest = old.w + (sx > 0 ? sides.right : (sx < 0 ? sides.left : 2 * Math.min(sides.left, sides.right)));
    var words = spec.text.replace(/ /g, '\n');      // every word on a line of its own: as wide as the longest one
    /** The box for the letters in `pt`; ok = the page has room for it. */
    var boxAt = function (pt, atLeast) {
      var line = at(pt, 0);
      var need = up((line.width + line.indent) * SLACK);
      var word = wasTorn || arc ? 0 : at(pt, 0, { text: words });
      word = word && up((word.width + word.indent) * SLACK);
      var want = Math.max(old.w, atLeast || 0, word, !widen ? 0 : (column ? up(old.w * pt / was.fontSizePt) : need));
      var w = Math.min(want, Math.floor(widest * 100 + 1e-6) / 100);
      w = Math.max(w, old.w);
      var wrap = !arc && (next.wrap || need > w + 0.001);
      var h = Math.max(old.h, up(tall(at(pt, w, { wrap: wrap })) - (wrap ? 0 : over)));
      var room = roomAround(Object.assign({}, old, boxFrom(old, w, old.h, sx, sy, 0)), chain, area);
      var there = sy > 0 ? room.down : room.up;
      var back = sy > 0 ? room.up : room.down;
      var lift = Math.max(0, h - old.h - there);
      var ok = word <= w + 0.001 && (wrap || need <= Math.max(w, old.w) + 0.001) && lift <= back + 0.01;
      if (!ok && widen && !atLeast && w < widest - 0.01) { return boxAt(pt, widest); }     // a column that would run out of the page becomes wider than its line breaks need
      if (lift > back) { h = Math.floor((old.h + there + back) * 100) / 100; lift = back; }      // more than a page holds: the box ends with it
      return Object.assign(boxFrom(old, w, h, sx, sy, lift), { wrap: wrap, ok: ok, pt: pt });
    };
    var box = boxAt(size);
    if (!box.ok) {
      // the page is full: the largest size that fits (on the grid of the engine, so it finds the same one)
      var smallest = Math.min(next.minFontSize, size);
      smallest -= Math.max(0, Math.floor((smallest - SMALLEST) / STEP)) * STEP;
      var low = 0;
      var high = Math.ceil((size - smallest) / STEP) - 1;
      var best = null;
      while (low <= high) {
        var mid = (low + high) >> 1;
        var b = boxAt(smallest + mid * STEP);
        if (b.ok) { best = b; low = mid + 1; } else { high = mid - 1; }
      }
      box = best || boxAt(smallest);
      if (asked && size > was.fontSizePt && box.pt <= was.fontSizePt) { return { fontSize: old.fontSize, minFontSize: old.minFontSize }; }
    }
    var out = { x: box.x, y: box.y, w: box.w, h: box.h, wrap: box.wrap };
    if (box.pt < size) {
      if (asked) { out.fontSize = box.pt; out.minFontSize = Math.min(next.minFontSize, box.pt); }
      else { out.fit = 'shrink'; out.minFontSize = Math.min(next.minFontSize, box.pt); }        // shorter words get their size back, in a series every record its own
    }
    return Object.assign(out, hold(Object.assign({}, next, out), box.pt, values));
  }

  /**
   * Completes a patch for a text so that its words keep the size they are seen in (or get the one the patch asks for with `fontSize`): with the box, the wrapping and, on a full page, the size that go with it.
   * One undo step with the change itself. `values`: the values after the change when they change too (a new sample), `oldValues`: those before it when the document has the new ones already.
   * An empty patch only asks for the height (a new text that is on no page yet).
   */
  function patch(e, change, values, oldValues) {
    if (e.type !== 'text') { return change; }
    var given = function (k) { return change[k] !== undefined; };
    var known = D.app.locate(e.id, false);
    if (given('fit') && change.fit !== 'shrink' && e.fit === 'shrink') { return Object.assign({ fontSize: sizeOf(e) }, change); }      // it stays as large as it was seen
    if (given('fit') || given('wrap') || given('curve') || (given('minFontSize') && !given('fontSize')) || !known || !Object.keys(change).length) {
      if (e.fit === 'shrink' || change.fit === 'shrink' || e.curve || change.curve) { return change; }
      var h = up(layout(applied(e, change), { fit: 'none' }, values).height);
      return h > e.h + 0.01 ? Object.assign(change, { h: h }) : change;
    }
    var next = applied(e, change);
    var asked = given('fontSize');
    var column = e.wrap && layout(e, null, oldValues).lines.some(function (l) { return !l.first; });
    var widen = e.fit === 'shrink' || !e.wrap || !!e.curve || (asked && !column);       // a text that never shrinks stands in a column somebody drew
    return Object.assign(change, grow(e, next, asked ? change.fontSize : sizeOf(e, oldValues), asked, widen, values || D.app.computeValues(), oldValues));
  }

  // ================================================================================================ the styles of single words

  /** A text with a patch laid over it, its spans as they are afterwards (app.setProps does the same to the real one). */
  function applied(e, change) {
    var next = Object.assign({}, e, change);
    settleSpans(next, change, e.text);
    return next;
  }

  /**
   * The spans after a change of the text (AiDocOps.ClearSpans is the same on the server): new words without new spans drop them, a weight, a colour ... for the whole text takes the place of that of its words.
   * An element without a styled word has no property `spans`.
   */
  function settleSpans(e, change, oldText) {
    if (e.type !== 'text' || !('spans' in e)) { return; }
    var list = e.spans || [];
    if (!('spans' in change)) {
      var gone = Object.keys(change).map(function (k) { return OF_SPAN[k]; }).filter(Boolean);
      if (e.text !== oldText) { list = []; }
      else if (gone.length) { list = list.map(function (s) { var c = Object.assign({}, s); gone.forEach(function (k) { delete c[k]; }); return c; }); }
    }
    list = Engine.normalizeSpans(list, e.text, e);
    if (list.length) { e.spans = list; } else { delete e.spans; }
  }

  /** The spans of `from` for the words `to` (one place was changed: typing, pasting, deleting). What is typed takes the style of the letter before it, what replaces something the style of its first letter. */
  function rebase(spans, from, to) {
    if (!spans || !spans.length || from === to) { return spans; }
    var max = Math.min(from.length, to.length);
    var head = 0;
    while (head < max && from[head] === to[head]) { head++; }
    var tail = 0;
    while (tail < max - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) { tail++; }
    return splice(spans, head, from.length - tail, to.length - tail - head);
  }

  /** The spans after the letters [head, end) were replaced by `count` others (the same rule as rebase, for whoever knows the place). */
  function splice(spans, head, end, count) {
    var fresh = head + count;
    var typed = end === head;
    return (spans || []).map(function (s) {
      var a = s.start < head || (s.start === head && (!typed || head === 0)) ? s.start : (s.start >= end ? s.start + fresh - end : fresh);
      var b = s.end < head || (s.end === head && !typed) ? s.end : (s.end >= end ? s.end + fresh - end : (s.start <= head ? fresh : a));
      return Object.assign({}, s, { start: a, end: Math.max(a, b) });
    }).filter(function (s) { return s.end > s.start; });
  }

  /** Replaces every match in the words of a text (a field got another key); the styles stay on their words. Returns the patch { text, spans }. */
  function replaceWords(e, pattern, replacer) {
    var cuts = [];
    var text = e.text.replace(pattern, function (all) {
      var word = String(replacer.apply(null, arguments));
      var at = arguments[arguments.length - 2];
      cuts.push({ from: at, to: at + all.length, by: word.length - all.length });
      return word;
    });
    var move = function (p, last) {
      return cuts.reduce(function (q, c) { return p >= c.to ? q + c.by : (p > c.from ? q + (last ? c.to + c.by : c.from) - p : q); }, p);
    };
    return { text: text, spans: e.spans && e.spans.map(function (s) { return Object.assign({}, s, { start: move(s.start, false), end: move(s.end, true) }); }) };
  }

  /** The spans with a change ({ weight, italic, underline, strike, color }) laid over the letters [from, to). */
  function restyle(spans, from, to, change) {
    var out = [];
    var at = from;
    var add = function (a, b, style) { if (b > a) { out.push(Object.assign({}, style, { start: a, end: b })); } };
    (spans || []).slice().sort(function (a, b) { return a.start - b.start; }).forEach(function (s) {
      add(s.start, Math.min(s.end, from), s);
      var a = Math.max(s.start, from);
      var b = Math.min(s.end, to);
      if (b > a) { add(at, a, change); add(a, b, Object.assign({}, s, change)); at = b; }
      add(Math.max(s.start, to), s.end, s);
    });
    add(at, to, change);
    return out;
  }

  // ================================================================================================ the buttons for bold, italic ... and the colour

  /** The words that are marked in the open text field when `ids` is its text: { e, text, spans, from, to }, else null (then the buttons mean whole texts). */
  function marked(ids) {
    var edit = D.app.editing;
    return edit && edit.marked && ids.length === 1 && ids[0] === edit.id ? edit.marked() : null;
  }

  /** The value of a field has one style: whoever marked a part of it is told that the whole of it changes. */
  function tellWhole(ids) {
    var edit = D.app.editing;
    if (edit && edit.sample && ids[0] === edit.id && edit.field.part()) { D.toast(say('Der Stil gilt für das ganze Feld.')); }
  }

  /** The looks of the letters [from, to) of a text: one entry per piece. Spaces do not count (nobody sees that the space between two bold words is not bold), unless there is nothing else. */
  function looksOf(e, text, spans, from, to) {
    var out = [];
    var add = function (a, b, s) {
      a = Math.max(a, from);
      b = Math.min(b, to);
      if (b > a) { out.push({ blank: !/\S/.test(text.slice(a, b)), bold: (s.weight || e.fontWeight) >= 600, italic: s.italic === undefined ? e.italic : s.italic, underline: s.underline === undefined ? e.underline : s.underline, strike: s.strike === undefined ? e.strike : s.strike, color: s.color || e.color }); }
    };
    var at = 0;
    (spans || []).forEach(function (s) { add(at, s.start, {}); add(s.start, s.end, s); at = s.end; });
    add(at, text.length, {});
    var seen = out.filter(function (l) { return !l.blank; });
    return seen.length ? seen : (out.length ? out : [{ bold: e.fontWeight >= 600, italic: e.italic, underline: e.underline, strike: e.strike, color: e.color }]);
  }

  /** What the buttons of the toolbar show: { bold, italic, underline, strike: true | false | 'mixed', color } (the colour of the first letters) of the marked words, else of whole texts. */
  function state(ids) {
    var m = marked(ids);
    var looks = [];
    if (m) { looks = looksOf(m.e, m.text, m.spans, m.from, m.to); }
    else {
      var edit = D.app.editing;
      ids.map(D.app.element).filter(function (e) { return e && e.type === 'text'; }).forEach(function (e) {
        var words = edit && edit.words && edit.id === e.id ? edit.words() : e;       // what is in the field and not in the document yet
        looks = looks.concat(looksOf(e, words.text, words.spans, 0, words.text.length));
      });
    }
    var of = function (key) {
      var on = looks.filter(function (l) { return l[key]; }).length;
      return on === 0 ? false : (on === looks.length ? true : 'mixed');
    };
    return { bold: of('bold'), italic: of('italic'), underline: of('underline'), strike: of('strike'), color: looks.length ? looks[0].color : '#000000' };
  }

  function nearest(list, target) { return list.reduce(function (best, w) { return Math.abs(w - target) < Math.abs(best - target) ? w : best; }, list[0]); }

  /** The weight of the font of a text that "bold" (or "not bold") stands for; `own` = the weight to go back to when it is one already. */
  function weightFor(e, bold, own) {
    var font = D.app.fontIndex.find(function (x) { return x.family === e.fontFamily; });
    var list = font ? font.weights : [400, 700];
    if (own !== undefined && (own >= 600) === bold) { return own; }
    if (!bold) { return list.indexOf(400) >= 0 ? 400 : nearest(list, 400); }
    var heavy = list.filter(function (w) { return w >= 600; });
    return heavy.length ? nearest(heavy, 700) : 700;
  }

  /** "Bold", "italic", "underline", "strike": on unless all of it has it already. For the marked words, else for whole texts (whose words lose a style of their own for it). */
  function toggle(ids, which) {
    var on = state(ids)[which] !== true;
    var m = marked(ids);
    if (m) {
      var c = {};
      c[which === 'bold' ? 'weight' : which] = which === 'bold' ? weightFor(m.e, on, m.e.fontWeight) : on;
      D.app.editing.style(c);
      return;
    }
    tellWhole(ids);
    D.app.setProps(ids, function (e) {
      var c = {};
      if (which === 'bold') { c.fontWeight = weightFor(e, on); } else { c[which] = on; }
      return which === 'bold' || which === 'italic' ? patch(e, c) : c;       // only these change how wide the words are
    }, { merge: false });
  }

  /** The text colour. `final` false: it is still being dragged in the picker; all of that and the value it ends with are one undo step. */
  function setColour(ids, value, final) {
    if (typeof value !== 'string') { return; }
    if (marked(ids)) { D.app.editing.style({ color: value }, 'colour', final); return; }
    D.app.setProps(ids, { color: value }, { merge: 'tb:colour:' + ids.join(','), mergeMs: 1500 });
    if (final) { D.app.lastMerge = null; tellWhole(ids); }
  }

  // ================================================================================================ the value of a field, typed on the canvas

  /** The sign that groups the digits of the numbers of a field ("1.234"); '' for a field whose value is shown as it is typed. */
  function groupSign(field, locale) {
    if ((field.type !== 'price' && field.type !== 'number') || (field.type === 'number' && !D.isNum(field.decimals))) { return ''; }
    return Engine.formatValue({ type: 'number', decimals: 0 }, '1234567', locale).replace(/\d/g, '').charAt(0);
  }

  /** The value of a field as it is typed: without the signs that group its digits. With them a digit more or less would leave "1.2345", and nobody could say what number that is. */
  function typedForm(field, shown, locale) {
    var sign = groupSign(field, locale);
    return sign && /\d/.test(shown) ? shown.split(sign).join('') : shown;
  }

  /**
   * What somebody typed over the value they see becomes the sample of a field. "1.234" is one thousand two hundred thirty-four where the point groups the digits (DtEngine.parseNumber takes a single
   * separator for the decimal one), "0.125" is not.
   */
  function typedValue(field, typed, locale) {
    var sign = groupSign(field, locale);
    if (!sign) { return typed; }
    if (sign !== '.' && sign !== ',') { return typed.split(sign).join(''); }
    var grouped = sign === '.' ? /^\s*[+-]?[1-9]\d{0,2}\.\d{3}\D*$/ : /^\s*[+-]?[1-9]\d{0,2},\d{3}\D*$/;
    return grouped.test(typed) ? typed.replace(sign, '') : typed;
  }

  D.text = {
    layout: layout, sizeOf: sizeOf, hold: hold, setSize: setSize, patch: patch, applied: applied, settleSpans: settleSpans, rebase: rebase, splice: splice, restyle: restyle, replaceWords: replaceWords,
    state: state, toggle: toggle, setColour: setColour, typedForm: typedForm, typedValue: typedValue,
  };
})();
