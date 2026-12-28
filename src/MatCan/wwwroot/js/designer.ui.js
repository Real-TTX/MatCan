/* MatCan editor, part 4: small form building blocks used by the toolbar, the panels and the dialogs (D.ui.*). Each builder returns a handle { el, set(value), ... }:
   the caller keeps the handle and calls set() from its refresh function, so undo, the canvas and the controls always agree. An input that has the focus is never overwritten. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var ui = D.ui = {};

  /**
   * What a control is, said by the control itself: where the window of a program draws the toolbar, designer.options.js reads it from the elements (docs/HOST.md). { kind, ... as a field of a form in
   * the contract, value() what stands in it, fill(value, moving) somebody has changed it }. In a browser nobody asks.
   */
  ui.tell = function (el, what) { el._ui = what; return el; };

  /**
   * One thing of a grid of a panel, for the column of such a window (designer.side.js): of() says what it shows now ({ key, title, picture ... }, docs/HOST.md "The column"). A press clicks the element and a
   * drag is the one of D.dnd.attach, unless o has functions of its own: press(variant), turn(variant), drag(variant).
   */
  ui.tile = function (el, of, o) { return ui.tell(el, Object.assign({ kind: 'tile', of: of }, o)); };

  /** Words that change while a dialog is open: a line of its own, whatever stands in it. key: what it is called in the window of a program. */
  ui.note = function (el, key) { return ui.tell(el, { kind: 'note', title: key, value: function () { return el.textContent; } }); };

  /** The grid around them: o = { columns, look, turns }. */
  ui.tiles = function (el, o) { return ui.tell(el, Object.assign({ kind: 'tiles' }, o)); };

  /**
   * The end of a list that gets longer when it comes into view. o: has() is there more, load() get it. Handle: check() after something has changed (a tall panel shows the end at once and the observer only tells
   * when it comes INTO view), stop(). Where the end is not drawn at all (the window of a program has the column) nothing is loaded: the window asks for it.
   */
  ui.pager = function (end, o) {
    var near = function () { return o.has() && end.getClientRects().length > 0 && end.getBoundingClientRect().top < window.innerHeight + 240; };
    var check = function () { var guard = 0; while (guard++ < 40 && near()) { if (o.load() !== true) { return; } } };
    var observer = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) { if (entries.some(function (e) { return e.isIntersecting; })) { check(); } }, { rootMargin: '240px' }) : null;
    if (observer) { observer.observe(end); }
    ui.tell(end, { kind: 'more', has: o.has, load: o.load });
    return { check: function () { requestAnimationFrame(check); }, stop: function () { if (observer) { observer.disconnect(); } } };
  };

  /** Numbers and sliders: the end of a movement says the last value once more, which would be a step of the undo of its own. */
  function filler(apply, commit) {
    var seen = null;
    return function (v, moving) {
      if (v !== seen) { apply(v); }
      seen = moving ? v : null;
      if (!moving && commit) { commit(v); }
    };
  }

  /** A labelled control: <div class="dt-f"><label>…</label>control</div>. */
  ui.field = function (label, control, cls, forId) {
    if (label && control && !forId && !control.id && /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) { control.id = D.uid('dt-c'); }
    var el = D.el('div', { class: 'dt-f' + (cls ? ' ' + cls : '') }, [label ? D.el('label', { class: 'dt-f__label', for: forId || (control && control.id) || null, text: label }) : null, control]);
    el._label = label;
    return el;
  };

  /** An icon button. options: cls, disabled, pressed (initial), keepEdit. */
  ui.iconButton = function (icon, label, onClick, options) {
    var o = options || {};
    var b = D.el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm dt-ib' + (o.cls ? ' ' + o.cls : ''), title: label, 'aria-label': label, disabled: o.disabled });
    b.appendChild(D.icon(icon));
    b.addEventListener('click', onClick);
    return b;
  };

  ui.textButton = function (icon, label, onClick, options) {
    var o = options || {};
    var b = D.el('button', { type: 'button', class: 'mat-btn ' + (o.primary ? 'mat-btn--primary' : 'mat-btn--secondary') + ' mat-btn--sm' + (o.cls ? ' ' + o.cls : ''), title: o.title || null, disabled: o.disabled });
    if (icon) { b.appendChild(D.icon(icon)); }
    b.appendChild(D.el('span', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };

  /**
   * A number input. options: value, min, max, step, digits, suffix, disabled, label (aria), onInput(v) per valid keystroke, onCommit(v) on Enter/blur.
   * Handle: el (wrapper), input, set(v).
   */
  ui.number = function (o) {
    var id = D.uid('dt-num');
    var input = D.el('input', { type: 'text', class: 'mat-input mat-input--sm dt-num', id: id, inputmode: 'decimal', disabled: o.disabled, autocomplete: 'off', 'aria-label': o.label || null, spellcheck: 'false' });
    var digits = o.digits === undefined ? 2 : o.digits;
    var show = function (v) { input.value = D.isNum(v) ? String(D.round(v, digits)).replace('.', DtText.point) : ''; };
    var parse = function () {
      var v = parseFloat(String(input.value).replace(',', '.'));
      if (!isFinite(v)) { return null; }
      if (o.min !== undefined) { v = Math.max(o.min, v); }
      if (o.max !== undefined) { v = Math.min(o.max, v); }
      return v;
    };
    show(o.value);
    input.addEventListener('input', function () { var v = parse(); if (v !== null && o.onInput) { o.onInput(v); } });
    input.addEventListener('keydown', function (ev) {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();       // or the key goes on to the words as a line break
        input.blur();
        if (D.app.editing && D.app.editing.focus) { D.app.editing.focus(); }     // the text field it was typed for is still open: the keys go back to the words
      } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        ev.preventDefault();
        var v = parse();
        if (v === null) { return; }
        var step = (o.step || 1) * (ev.shiftKey ? 10 : 1) * (ev.key === 'ArrowUp' ? 1 : -1);
        v = D.round(v + step, 6);
        if (o.min !== undefined) { v = Math.max(o.min, v); }
        if (o.max !== undefined) { v = Math.min(o.max, v); }
        show(v);
        if (o.onInput) { o.onInput(v); }
      }
    });
    input.addEventListener('blur', function () { var v = parse(); if (v !== null && o.onCommit) { o.onCommit(v); } if (v === null && o.value !== undefined) { show(o.get ? o.get() : o.value); } });
    var wrap = D.el('div', { class: 'dt-numwrap' }, [input, o.suffix ? D.el('span', { class: 'dt-numwrap__suffix', text: o.suffix }) : null]);
    ui.tell(wrap, { kind: 'number', title: o.label, min: o.min, max: o.max, step: o.step || 1, digits: digits, unit: o.suffix || '', off: function () { return input.disabled; }, value: parse,
      fill: filler(function (v) { show(v); if (o.onInput) { o.onInput(v); } }, o.onCommit) });
    return { el: wrap, input: input, set: function (v) { if (document.activeElement !== input) { show(v); } } };
  };

  /** A select. options: items [[value, label, cssClass?]], value, onChange(value), label (aria), disabled. */
  ui.select = function (o) {
    var id = D.uid('dt-sel');
    var select = D.el('select', { class: 'mat-select mat-select--sm', id: id, disabled: o.disabled, 'aria-label': o.label || null });
    o.items.forEach(function (it) { select.appendChild(D.el('option', { value: it[0], text: it[1], class: it[2] || null })); });
    var set = function (v) {
      var s = String(v === null || v === undefined ? '' : v);
      if (!Array.prototype.some.call(select.options, function (opt) { return opt.value === s; }) && s !== '') { select.insertBefore(D.el('option', { value: s, text: s }), select.firstChild); }
      select.value = s;
    };
    set(o.value);
    select.addEventListener('change', function () { o.onChange(select.value); });
    ui.tell(select, { kind: 'list', title: o.label, options: o.items.map(function (it) { return { value: String(it[0]), text: it[1] }; }), off: function () { return select.disabled; }, value: function () { return select.value; },
      fill: function (v) { set(v); o.onChange(select.value); } });
    return { el: select, select: select, set: function (v) { if (document.activeElement !== select) { set(v); } } };
  };

  /**
   * One row of chips that is wider than the panel: a finger swipes it, a mouse gets a round button at the end that has more. options: label (aria), items [{ value, label }], value (the pressed one; undefined = plain
   * buttons that lead somewhere), onPick(value). Handle: el, set(value).
   */
  ui.chipRow = function (o) {
    var toggles = o.value !== undefined;
    var scroller = D.el('div', { class: 'dt-chiprow__list', role: 'group', 'aria-label': o.label });
    var chips = o.items.map(function (it) {
      var b = D.el('button', { type: 'button', class: 'dt-chiprow__chip', 'data-chip': it.value, text: it.label });
      b.addEventListener('click', function () { if (toggles) { set(it.value); } o.onPick(it.value); });
      scroller.appendChild(b);
      return b;
    });
    var turn = function (side, icon, label) {
      var b = D.el('button', { type: 'button', class: 'dt-chiprow__turn dt-chiprow__turn--' + side, 'aria-label': label, tabindex: '-1', hidden: true }, D.icon(icon));
      b.addEventListener('click', function () { scroller.scrollBy({ left: (side === 'prev' ? -1 : 1) * scroller.clientWidth * 0.75, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
      return b;
    };
    var prev = turn('prev', 'chevron-left', say('Zurückblättern'));
    var next = turn('next', 'chevron-right', say('Weiterblättern'));
    var el = D.el('div', { class: 'dt-chiprow' }, [scroller, prev, next]);
    // half a pixel of rounding is no more to scroll
    var refresh = function () { prev.hidden = scroller.scrollLeft <= 2; next.hidden = scroller.scrollLeft >= scroller.scrollWidth - scroller.clientWidth - 2; };
    scroller.addEventListener('scroll', refresh, { passive: true });
    if ('ResizeObserver' in window) { new ResizeObserver(refresh).observe(scroller); }
    var set = function (value) {
      chips.forEach(function (b, i) {
        var on = o.items[i].value === value;
        b.setAttribute('aria-pressed', String(on));
        // only the row scrolls (scrollIntoView would also move the panel)
        if (on && scroller.clientWidth) { scroller.scrollLeft = b.offsetLeft - (scroller.clientWidth - b.offsetWidth) / 2; }
      });
    };
    if (toggles) { set(o.value); requestAnimationFrame(function () { set(o.value); }); }
    requestAnimationFrame(refresh);
    ui.tell(el, { kind: 'chips', title: o.label, options: o.items.map(function (it) { return { value: it.value, text: it.label }; }),
      value: function () { var i = toggles ? chips.findIndex(function (b) { return b.getAttribute('aria-pressed') === 'true'; }) : -1; return i < 0 ? null : o.items[i].value; },
      fill: function (v) { var i = o.items.findIndex(function (it) { return it.value === v; }); if (i >= 0) { chips[i].click(); } } });
    return { el: el, set: set };
  };

  /** A group of toggle buttons (one active): options [{ value, label?, icon?, title }], value, onChange(value). */
  ui.segmented = function (o) {
    var group = D.el('div', { class: 'mat-seg dt-seg', role: 'group', 'aria-label': o.label || null });
    var buttons = o.options.map(function (opt) {
      var b = D.el('button', { type: 'button', class: 'mat-seg__btn', title: opt.title || opt.label, 'aria-label': opt.title || opt.label, disabled: o.disabled, 'data-value': opt.value });
      if (opt.icon) { b.appendChild(D.icon(opt.icon)); } else { b.appendChild(D.el('span', { text: opt.label })); }
      b.addEventListener('click', function () { o.onChange(opt.value); });
      group.appendChild(b);
      return b;
    });
    var now = o.value;
    var set = function (v) { now = v; buttons.forEach(function (b, i) { b.setAttribute('aria-pressed', String(o.options[i].value === v)); }); };
    set(o.value);
    ui.tell(group, { kind: 'choice', title: o.label, options: o.options.map(function (opt) { return { value: opt.value, text: opt.icon ? opt.title : opt.label, icon: opt.icon }; }), off: function () { return !!o.disabled; }, value: function () { return now; }, fill: o.onChange });
    return { el: group, set: set };
  };

  /** A switch with a text. options: label, value, onChange(bool), disabled. */
  ui.switchBox = function (o) {
    var input = D.el('input', { type: 'checkbox', disabled: o.disabled });
    var lab = D.el('label', { class: 'mat-switch dt-switch' }, [input, D.el('span', { class: 'mat-switch__track' }), D.el('span', { text: o.label })]);
    input.checked = !!o.value;
    input.addEventListener('change', function () { o.onChange(input.checked); });
    ui.tell(lab, { kind: 'toggle', label: o.label, off: function () { return input.disabled; }, value: function () { return input.checked; }, fill: function (v) { input.checked = !!v; o.onChange(input.checked); } });
    return { el: lab, set: function (v) { input.checked = !!v; } };
  };

  var inputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

  /**
   * Draws the filled part of a range input (.dt-range), now and whenever its value changes. CSS cannot read the value of an input, so it gets the two ends of the filled part (0 to 1):
   * from the minimum to the value, or from zero to the value when the range goes below zero (brightness, curve). A value set by a script fires no event (the zoom slider follows the
   * wheel, the buttons and "Einpassen" that way), therefore the property itself is watched on this one element.
   */
  ui.range = function (range) {
    var min = Number(range.min);
    var max = Number(range.max);
    var at = function (v) { return max > min ? D.clamp((v - min) / (max - min), 0, 1) : 0; };
    var zero = at(min < 0 && max > 0 ? 0 : min);
    var paint = function () {
      var value = at(Number(inputValue.get.call(range)));
      range.style.setProperty('--dt-range-from', String(D.round(Math.min(zero, value), 4)));
      range.style.setProperty('--dt-range-to', String(D.round(Math.max(zero, value), 4)));
    };
    Object.defineProperty(range, 'value', { configurable: true, enumerable: true, get: function () { return inputValue.get.call(range); }, set: function (v) { inputValue.set.call(range, v); paint(); } });
    // A finger that wants to scroll the panel and comes down on a slider moves the thumb at once; only then the browser takes the touch for the scroll (pointercancel). So nobody hears of the
    // new value (it would be a step of the undo) before the finger moves along the slider or leaves the screen. This listener is the first one of the element and can stop the others.
    var held = null;            // { value, x }: the value before a touch that may still become a scroll
    var release = function () {
      var before = held;
      held = null;
      if (before && range.value !== before.value) { range.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    range.addEventListener('input', function (ev) { paint(); if (held) { ev.stopImmediatePropagation(); } });
    range.addEventListener('pointerdown', function (ev) { held = ev.pointerType === 'touch' ? { value: range.value, x: ev.clientX } : null; });
    range.addEventListener('pointermove', function (ev) { if (held && Math.abs(ev.clientX - held.x) > 6) { release(); } });
    range.addEventListener('pointerup', release);
    range.addEventListener('pointercancel', function () { if (held) { range.value = held.value; held = null; } });
    paint();
    return range;
  };
  D.$$('.dt-range').forEach(ui.range);   // the zoom slider is in the page already

  /** A range slider with a number: options min, max, step, value, suffix, onInput(v), label. */
  ui.slider = function (o) {
    var range = ui.range(D.el('input', { type: 'range', class: 'dt-range', min: o.min, max: o.max, step: o.step || 1, 'aria-label': o.label || null, disabled: o.disabled }));
    range.value = String(o.value);
    var number = ui.number({ value: o.value, min: o.min, max: o.max, step: o.step || 1, digits: o.digits === undefined ? 0 : o.digits, suffix: o.suffix, label: o.label, disabled: o.disabled,
      onInput: function (v) { range.value = String(v); o.onInput(v); }, onCommit: function (v) { range.value = String(v); o.onInput(v); } });
    range.addEventListener('input', function () { var v = Number(range.value); number.set(v); number.input.value = String(D.round(v, o.digits === undefined ? 0 : o.digits)).replace('.', DtText.point); o.onInput(v); });
    var el = D.el('div', { class: 'dt-slider' }, [range, D.el('div', { class: 'dt-slider__num' }, number.el)]);
    ui.tell(el, { kind: 'slider', title: o.label, min: o.min, max: o.max, step: o.step || 1, digits: o.digits === undefined ? 0 : o.digits, unit: o.suffix || '', exact: true, off: function () { return range.disabled; }, value: function () { return Number(range.value); },
      fill: filler(function (v) { range.value = String(v); number.set(v); o.onInput(v); }) });
    return { el: el, set: function (v) { if (document.activeElement !== range) { range.value = String(v); } number.set(v); } };
  };

  /**
   * A colour field: a button with a swatch and the hex value that opens the colour picker. options: label (aria and title), get() -> '#rrggbb' | gradient | null, apply(value, final),
   * allowNone, noneLabel, allowGradient, disabled, open() (instead of the picker at this button). Handle: el, set() (draws the swatch from get()).
   */
  ui.colour = function (o) {
    var b = D.el('button', { type: 'button', class: 'dt-colourfield', title: o.label, 'aria-label': o.label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', disabled: o.disabled });
    var chip = D.el('span', { class: 'dt-colourfield__chip' });
    var text = D.el('span', { class: 'dt-colourfield__text' });
    b.appendChild(chip);
    b.appendChild(text);
    var set = function () {
      var v = o.get();
      var none = v === null || v === undefined;
      chip.classList.toggle('is-none', none);
      if (typeof v === 'string') { chip.style.setProperty('--dt-swatch', v); chip.style.removeProperty('background-image'); text.textContent = v; }
      else if (v && typeof v === 'object' && v.stops && D.gradient) { chip.style.setProperty('--dt-swatch', 'transparent'); chip.style.setProperty('background-image', D.gradient.css(v.angle, v.stops)); text.textContent = say('Verlauf'); }
      else { chip.style.setProperty('--dt-swatch', 'transparent'); chip.style.removeProperty('background-image'); text.textContent = o.noneLabel || say('Keine'); }
    };
    set();
    b.addEventListener('click', function () {
      if (o.open) { o.open(); return; }
      D.colors.open(b, { title: o.label, get: o.get, allowNone: o.allowNone, noneLabel: o.noneLabel, allowGradient: o.allowGradient, onChange: function (v, final) { o.apply(v, final); set(); } });
    });
    ui.tell(b, { kind: 'colour', title: o.label, colours: o, off: function () { return b.disabled; }, value: o.get, fill: function (v, moving) { o.apply(v, !moving); set(); } });
    return { el: b, set: set };
  };

  /** A section of a panel: a title and a body. */
  ui.section = function (title, kids, cls) {
    return D.el('section', { class: 'dt-sec' + (cls ? ' ' + cls : '') }, [title ? D.el('h3', { class: 'dt-sec__title', text: title }) : null, D.el('div', { class: 'dt-sec__body' }, kids)]);
  };

  /** Shows `text` as a one-line error/hint element that can be hidden. */
  ui.message = function (cls) { return D.el('p', { class: cls || 'dt-field__error', role: 'alert', hidden: true }); };

  /**
   * The keyboard of a toolbar: one stop of the Tab key, the arrows (and Pos1, Ende) walk through items() (the controls that can be used now, in their order). In a text field the arrows move the
   * caret first and leave the field only at its end. Handle: sync() after the items changed.
   */
  ui.roving = function (bar, items) {
    var current = null;
    var sync = function () {
      var list = items();
      if (list.indexOf(current) < 0) { current = list[0] || null; }
      list.forEach(function (el) { el.tabIndex = el === current ? 0 : -1; });
    };
    bar.addEventListener('focusin', function (ev) { if (items().indexOf(ev.target) >= 0) { current = ev.target; sync(); } });
    bar.addEventListener('keydown', function (ev) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) { return; }
      var list = items();
      var i = list.indexOf(ev.target);
      if (i < 0) { return; }
      var to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1 }[ev.key];
      if (to === undefined) { return; }
      if (ev.target.tagName === 'INPUT') {
        var end = ev.key === 'ArrowRight' ? ev.target.value.length : 0;
        if (ev.key === 'Home' || ev.key === 'End' || ev.target.selectionStart !== end || ev.target.selectionEnd !== end) { return; }
      }
      ev.preventDefault();
      ev.stopPropagation();
      var next = list[(to + list.length) % list.length];
      next.focus({ preventScroll: true });
      if (next.scrollIntoView) { next.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    }, true);   // before the number field, which keeps its keys to itself
    return { sync: sync };
  };

  /** Runs fn when Enter is pressed in an input. */
  ui.onEnter = function (input, fn) { input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); fn(); } }); };
})();
