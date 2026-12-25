/* MatCan: a template as people meet it: the TILE (gallery, start page, team templates) and the dialog "Vorlage ansehen" (plan 6, docs/PLAN-TEMPLATES.md section 2).
     window.DtTemplatePreview.tile(family)             the tile of a family, the same markup as Pages/Shared/_TemplateTile.cshtml (change both); family.start = the variant it begins with
     window.DtTemplatePreview.open(family, startId)    family = { key, name, start, variants: [{ id, name, variant, size, formatName, formatNote, fold, colour, ratio, thumbnailUrl, description, canEdit }] }
     window.DtTemplatePreview.openById(id)             asks GET /api/templates/{id}/family first, unless a tile of this page knows the family already
   The tile: a click anywhere opens the dialog (one link that covers the tile; without script it leads to the page "Design erstellen"), a mouse over a swatch shows that variant, "Verwenden"
   (data-use-template, create.js) appears on the picture, "⋯" has what people who manage the template may do. Everything listens at the document, so tiles of the server and of the script behave the same.
   The dialog: the pages large, name and format, "Vorlage verwenden", the variants as small pictures (drawn when they come into view). The pages are drawn through designs.js (data-dt-preview +
   data-dt-preview-page), so fonts, media and icons are resolved the way the thumbnails do it. A dashed line shows where a folded card folds: it is a rule of this dialog (CSS), nothing of the design.
   Names only through textContent. Needs dt-ui.js, dt-engine.js, designs.js and create.js; dt-menu.js for the menu. */
(function () {
  'use strict';

  var U = window.DtUi;
  if (!U) { return; }
  var el = U.el;
  var counter = 0;
  var known = new Map();      // variant id -> family: a tile the script made opens its dialog without asking the server again

  // ================================================================================================ the tile

  var SWATCHES = 5;

  function ratioOf(v) { return v.ratio || (v.height ? v.width / v.height : 1); }
  function lineOf(v) { return v.formatName || v.size || ''; }
  function labelOf(v, i) { return v.variant || ('Variante ' + (i + 1)); }

  /** The custom properties of a tile come from data attributes (the page has no inline styles): the proportions of the picture and the colour of the variant. */
  function dress(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-ar], [data-colour]'), function (node) {
      if (node.getAttribute('data-ar')) { node.style.setProperty('--dt-arn', node.getAttribute('data-ar')); }
      if (/^#[0-9a-f]{6}$/i.test(node.getAttribute('data-colour') || '')) { node.style.setProperty('--dt-sw', node.getAttribute('data-colour')); }
    });
  }

  /** The picture of a variant: the saved one, else drawn by designs.js when it comes into view. The span around it has the right proportions from the start, so nothing jumps. */
  function thumb(v, cls) {
    var url = v.thumbnailUrl;
    var box = url
      ? el('span', { class: 'dt-designthumb' }, el('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' }))
      : el('span', { class: 'dt-designthumb', 'data-dt-preview': String(v.id), 'data-dt-preview-url': '/api/designs/' + v.id, 'aria-hidden': 'true' });
    var frame = el('span', { class: cls, 'data-variant-id': String(v.id), 'data-ar': String(ratioOf(v)), 'data-colour': v.colour || '' }, box);
    if (!url && window.DtPreviews) { window.DtPreviews.add(box); }
    return frame;
  }

  /** The variants a tile shows as swatches (the twin of LibraryUi.TileVariants): all of them up to five, else four and "+N"; the shown one is always among them. */
  function swatchesOf(variants, start) {
    if (variants.length < 2) { return []; }
    if (variants.length <= SWATCHES) { return variants; }
    var shown = variants.slice(0, SWATCHES - 1);
    return shown.indexOf(start) >= 0 ? shown : [start].concat(variants.slice(0, SWATCHES - 2));
  }

  function tile(family) {
    var variants = family.variants;
    var start = variants.filter(function (v) { return v.id === family.start; })[0] || variants[0];
    var name = variants.length > 1 ? family.name : start.name;
    var swatches = swatchesOf(variants, start);
    variants.forEach(function (v) { known.set(v.id, family); });

    var pic = el('div', { class: 'dt-tg__pic' }, [
      el('a', { class: 'dt-tg__open', href: '/Designs/Create?template=' + start.id, 'data-preview-template': String(start.id), 'aria-label': 'Vorlage „' + name + '“ ansehen' }, thumb(start, 'dt-tg__thumb')),
      el('a', { class: 'mat-btn mat-btn--primary mat-btn--sm dt-tg__use', href: '/Designs/Create?template=' + start.id, 'data-use-template': String(start.id), 'aria-label': 'Vorlage „' + start.name + '“ verwenden', text: 'Verwenden' }),
      variants.some(function (v) { return v.canEdit; })
        ? el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--icon mat-btn--sm dt-tg__menu', 'data-tile-menu': '', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Mehr zu „' + name + '“' }, U.icon('more-horizontal'))
        : null,
    ]);
    var sub = el('div', { class: 'dt-tg__sub' }, el('span', { class: 'dt-tg__format', text: lineOf(start) }));
    if (swatches.length) {
      var group = el('span', { class: 'dt-tg__swatches', role: 'group', 'aria-label': variants.length + ' Varianten' }, swatches.map(function (v) {
        var label = labelOf(v, variants.indexOf(v));
        // not in the tab order: 24 tiles with five stops each would bury the page; the dialog has the variants for the keyboard
        return el('button', {
          type: 'button', class: 'dt-tg__swatch' + (v === start ? ' is-active' : ''), tabindex: '-1', 'data-variant-id': String(v.id), 'data-name': v.name, 'data-line': lineOf(v), 'data-ar': String(ratioOf(v)),
          'data-colour': v.colour || '', 'data-picture': v.thumbnailUrl || '', title: label, 'aria-label': label, 'aria-pressed': String(v === start),
        });
      }));
      if (variants.length > swatches.length) { group.appendChild(el('span', { class: 'dt-tg__more', text: '+' + (variants.length - swatches.length) })); }
      sub.appendChild(group);
    }
    var article = el('article', { class: 'dt-tpl dt-tg', 'data-template': String(start.id), 'data-variants': String(variants.length), 'data-family': family.key }, [pic, el('div', { class: 'dt-tg__name', text: name }), sub]);
    dress(article);
    return article;
  }

  /** Shows the variant of a swatch. The old picture stays until the new one is there: a mouse that runs over five swatches must not make the tile flicker. */
  function show(swatch) {
    var article = swatch.closest('.dt-tg');
    var id = swatch.getAttribute('data-variant-id');
    if (!article || article.getAttribute('data-template') === id) { return; }
    var open = article.querySelector('.dt-tg__open');
    var use = article.querySelector('[data-use-template]');
    article.setAttribute('data-template', id);
    open.setAttribute('data-preview-template', id);
    open.setAttribute('href', '/Designs/Create?template=' + id);
    use.setAttribute('data-use-template', id);
    use.setAttribute('href', '/Designs/Create?template=' + id);
    use.setAttribute('aria-label', 'Vorlage „' + swatch.getAttribute('data-name') + '“ verwenden');
    article.querySelector('.dt-tg__format').textContent = swatch.getAttribute('data-line');
    Array.prototype.forEach.call(article.querySelectorAll('.dt-tg__swatch'), function (s) { s.classList.toggle('is-active', s === swatch); s.setAttribute('aria-pressed', String(s === swatch)); });

    var frames = Array.prototype.slice.call(open.querySelectorAll('.dt-tg__thumb'));
    var frame = frames.filter(function (f) { return f.getAttribute('data-variant-id') === id; })[0];
    if (!frame) {
      frame = thumb({ id: Number(id), ratio: Number(swatch.getAttribute('data-ar')) || 1, colour: swatch.getAttribute('data-colour'), thumbnailUrl: swatch.getAttribute('data-picture') }, 'dt-tg__thumb is-waiting');
      open.appendChild(frame);
      dress(open);
      frames.push(frame);
    }
    whenDrawn(frame, function () {
      if (article.getAttribute('data-template') !== id) { return; }
      frames.forEach(function (f) { f.classList.toggle('is-waiting', f !== frame); });
    });
  }

  function whenDrawn(frame, done) {
    var box = frame.firstElementChild;
    var img = box.querySelector('img');
    if (img ? img.complete : (box.classList.contains('is-ready') || box.classList.contains('is-failed'))) { done(); return; }
    if (img) { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); return; }
    var watcher = new MutationObserver(function () { if (box.classList.contains('is-ready') || box.classList.contains('is-failed')) { watcher.disconnect(); done(); } });
    watcher.observe(box, { attributes: true, attributeFilter: ['class'] });
  }

  function openMenu(button) {
    var article = button.closest('.dt-tg');
    var id = article.getAttribute('data-template');
    // a team page puts the form "keine Vorlage mehr" next to the tile (its button asks first: data-confirm)
    var remove = article.parentElement ? article.parentElement.querySelector(':scope > form[data-tile-remove] button') : null;
    window.DtMenu.open([
      { label: 'Bearbeiten', icon: 'edit', run: function () { location.href = '/Designs/' + id + '/Designer'; } },
      { type: 'separator', hidden: !remove },
      { label: 'Nicht mehr als Vorlage anbieten', icon: 'x', hidden: !remove, run: function () { remove.click(); } },
    ], { anchor: button, align: 'end' }, { focusFirst: true });
  }

  // ================================================================================================ the dialog

  function pages(n) { return n + '\u00a0' + (n === 1 ? 'Seite' : 'Seiten'); }

  /** The descriptions of the templates say everything about them; here their first sentence is enough. */
  function firstSentence(text) {
    var found = /^.{20,}?[.!?](?=\s+[A-ZÄÖÜ]|$)/.exec(text || '');
    return found ? found[0] : (text || '');
  }

  function open(family, startId) {
    if (!family || !family.variants || !family.variants.length) { return null; }
    var id = 'dt-tpv-' + (++counter);
    var variants = family.variants;
    var state = { index: Math.max(0, variants.findIndex(function (v) { return v.id === Number(startId); })), seq: 0 };

    var close = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--icon dt-tpv__close', 'aria-label': 'Schließen', 'data-dialog-close': '' }, U.icon('x'));
    var pagesEl = el('div', { class: 'dt-tpv__pages', tabindex: '0', 'aria-label': 'Seiten der Vorlage', role: 'region' });
    var meta = el('p', { class: 'dt-tpv__meta' });      // says how many pages as soon as the document is there
    var variantName = el('span', { class: 'dt-tpv__variantname' });
    var head = el('div', { class: 'dt-tpv__head' }, [el('h2', { class: 'dt-tpv__name', id: id + '-t', text: variants.length > 1 ? family.name : variants[0].name }), meta]);
    var use = el('button', { type: 'button', class: 'mat-btn mat-btn--primary dt-tpv__use', 'data-tpv-use': '' }, el('span', { text: 'Vorlage verwenden' }));
    var edit = el('a', { class: 'mat-btn mat-btn--secondary', 'data-tpv-edit': '', href: '#' }, el('span', { text: 'Bearbeiten' }));
    var act = el('div', { class: 'dt-tpv__act' }, [use, edit]);
    var text = el('p', { class: 'dt-tpv__text' });
    var more = el('div', { class: 'dt-tpv__more' });
    var buttons = [];
    if (variants.length > 1) {
      var group = el('div', { class: 'dt-tpv__variants', role: 'radiogroup', 'aria-labelledby': id + '-v' }, variants.map(function (v, i) {
        var label = labelOf(v, i);
        var b = el('button', { type: 'button', class: 'dt-tpv__variant', role: 'radio', 'data-variant-id': String(v.id), 'aria-label': label, title: label }, el('span', { class: 'dt-tpv__variantpic' }, thumb(v, 'dt-tg__thumb')));
        b.addEventListener('click', function () { choose(i, false); });
        buttons.push(b);
        return b;
      }));
      group.addEventListener('keydown', function (ev) {
        var step = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 0);
        if (!step) { return; }
        ev.preventDefault();
        choose((state.index + step + variants.length) % variants.length, true);
      });
      dress(group);
      more.appendChild(el('h3', { class: 'dt-tpv__label', id: id + '-v' }, [el('span', { text: 'Variante: ' }), variantName]));
      more.appendChild(group);
    }
    more.appendChild(text);

    var dlg = el('dialog', { class: 'mat-dialog mat-dialog--xl dt-tpv', 'data-static': '', 'aria-labelledby': id + '-t' }, el('div', { class: 'dt-tpv__frame' }, [close, pagesEl, head, act, more]));
    document.body.appendChild(dlg);

    function drawPages(variant) {
      var token = ++state.seq;
      var url = '/api/designs/' + variant.id;
      function say(message) { pagesEl.textContent = ''; pagesEl.removeAttribute('data-pages'); pagesEl.appendChild(el('p', { class: 'dt-tpv__status', role: 'status', text: message })); }
      if (!window.DtPreviews || !window.DtPreviews.document) { say('Die Vorschau ist nicht verfügbar.'); return; }
      if (!pagesEl.firstChild) { say('Die Vorlage wird geladen …'); }
      window.DtPreviews.document(url).then(function (data) {
        if (token !== state.seq) { return; }
        var doc = window.DtEngine ? window.DtEngine.normalize(data.document) : data.document;
        var several = doc.pages.length > 1;
        pagesEl.textContent = '';
        pagesEl.scrollTop = 0;
        pagesEl.scrollLeft = 0;
        doc.pages.forEach(function (page, i) {
          var box = el('span', { class: 'dt-designthumb', 'data-dt-preview': String(variant.id), 'data-dt-preview-url': url, 'data-dt-preview-page': String(i), 'aria-hidden': 'true' });
          var sheet = el('div', { class: 'dt-tpv__sheet', 'data-fold': doc.fold || 'none' }, box);
          sheet.style.setProperty('--dt-arn', String(doc.width / doc.height));
          pagesEl.appendChild(el('figure', { class: 'dt-tpv__page', 'data-page': String(i) }, [sheet, several ? el('figcaption', { class: 'dt-tpv__caption', text: page.name || ('Seite ' + (i + 1)) }) : null]));
          window.DtPreviews.add(box);
        });
        pagesEl.setAttribute('data-pages', String(doc.pages.length));
        sayMeta(variant, doc.pages.length);
      }, function () {
        if (token === state.seq) { say('Die Vorlage konnte nicht geladen werden. Prüfe die Verbindung.'); }
      });
    }

    /** Two parts: the format, then the size and the pages. Beside the picture each has a line of its own, on a phone they stand in one (CSS). */
    function sayMeta(v, count) {
      meta.textContent = '';
      var size = [v.formatNote || v.size, count > 1 ? pages(count) : ''].filter(function (x) { return x; }).join(' · ');
      if (v.formatName) { meta.appendChild(el('span', { text: v.formatName })); meta.appendChild(document.createTextNode(' ')); }
      meta.appendChild(el('span', { text: size }));
    }

    function choose(i, focus) {
      state.index = i;
      var v = variants[i];
      drawPages(v);
      sayMeta(v, 1);
      variantName.textContent = labelOf(v, i);
      text.textContent = firstSentence(v.description);
      text.hidden = !v.description;
      buttons.forEach(function (b, k) { b.classList.toggle('is-active', k === i); b.setAttribute('aria-checked', String(k === i)); b.tabIndex = k === i ? 0 : -1; });
      use.setAttribute('aria-label', 'Vorlage „' + v.name + '“ verwenden');
      use.setAttribute('data-use-template', String(v.id));
      edit.hidden = !v.canEdit;
      edit.setAttribute('href', '/Designs/' + v.id + '/Designer');
      edit.setAttribute('aria-label', 'Vorlage „' + v.name + '“ bearbeiten');
      dlg.setAttribute('data-template', String(v.id));
      if (focus && buttons[i]) { buttons[i].focus(); }
    }

    // "Vorlage verwenden" carries data-use-template: create.js (document level) copies the template and opens the copy
    dlg.addEventListener('close', function () { state.seq++; setTimeout(function () { dlg.remove(); }, 0); });
    choose(state.index, false);
    window.MatUi.dialog.open(dlg);
    use.focus({ preventScroll: true });
    // the chosen variant may be the twelfth: its picture is scrolled into view inside the list, the dialog itself stays where it is
    if (buttons.length) {
      var b = buttons[state.index];
      var list = b.parentElement;
      list.scrollLeft = Math.max(0, b.offsetLeft - list.clientWidth / 2);
      if (more.scrollHeight > more.clientHeight + 1 && getComputedStyle(more).overflowY !== 'visible') { more.scrollTop = Math.max(0, b.offsetTop - more.clientHeight / 2); }
    }
    return { close: function () { window.MatUi.dialog.close(dlg, 'cancel'); }, dialog: dlg };
  }

  function openById(id) {
    if (known.has(Number(id))) { return Promise.resolve(open(known.get(Number(id)), id)); }
    return U.get('/api/templates/' + encodeURIComponent(id) + '/family').then(function (result) {
      if (!result.ok || !result.data) { U.toast(U.problem(result), 'danger'); return null; }
      return open(result.data, id);
    });
  }

  // ================================================================================================ the page

  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) { return; }
    var target = event.target;
    if (!(target instanceof Element)) { return; }
    var swatch = target.closest('.dt-tg__swatch');
    if (swatch) { event.preventDefault(); show(swatch); return; }
    var menu = target.closest('[data-tile-menu]');
    if (menu) { event.preventDefault(); if (window.DtMenu) { openMenu(menu); } return; }
    var trigger = target.closest('[data-preview-template]');
    if (!trigger) { return; }
    event.preventDefault();
    openById(trigger.getAttribute('data-preview-template'));
  });

  // a mouse that only crosses the swatches on its way to the picture means nothing: it has to rest on one for a moment
  var resting = 0;
  document.addEventListener('pointerover', function (event) {
    if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) { return; }
    clearTimeout(resting);
    var swatch = event.target.closest('.dt-tg__swatch');
    if (swatch) { resting = setTimeout(function () { show(swatch); }, 90); }
  });

  dress(document);

  window.DtTemplatePreview = { open: open, openById: openById, tile: tile };
})();
