/* MatCan: the gallery of templates (/Templates, plan 6, docs/PLAN-TEMPLATES.md section 2). The page is a shell; this script loads the families from GET /api/templates/gallery
   ({ total, templates, occasions, formats, families: [{ key, name, occasion, start, variants: [...] }] }) and makes one tile per family (DtTemplatePreview.tile). The occasions are one row of chips
   that is swiped (arrows for a mouse), the format is in the dialog "Filter" and stands below the bar as a chip while it is active, the search is a field (250 ms after the last key).
   Without a search the tiles stand under a heading per occasion; a search gives ONE list, the best hits first: a heading would tear the best apart.
   The address keeps the state (?occasion=&format=&q=); more tiles come with an IntersectionObserver and a button. Names only through textContent. Needs dt-ui.js, designs.js, template-preview.js. */
(function () {
  'use strict';

  var root = document.querySelector('[data-gallery]');
  var U = window.DtUi;
  var T = window.DtTemplatePreview;
  if (!root || !U || !T) { return; }
  var el = U.el;

  function part(name) { return document.querySelector('[data-gallery-' + name + ']'); }
  var searchInput = part('search');
  var formatSelect = part('format');
  var filterForm = part('filter-form');
  var filterButton = part('filter');
  var filterCount = part('filters');
  var active = part('active');
  var strip = part('strip');
  var chips = part('occasions');
  var info = part('info');
  var body = part('body');
  var more = part('more');
  var actions = part('actions');
  var empty = root.querySelector('[data-templates-empty]');
  var none = root.querySelector('[data-templates-none]');
  var bar = root.querySelector('.dt-gallery__bar');
  var scroller = root.closest('.mat-main');      // the content side scrolls, not the window
  var endpoint = root.getAttribute('data-endpoint');
  var PAGE = 24;

  var state = {
    q: root.getAttribute('data-start-q') || '',
    occasion: root.getAttribute('data-start-occasion') || '',
    format: root.getAttribute('data-start-format') || '',
    skip: 0, total: 0, loading: false, seq: 0, section: null, sectionName: null, occasions: [], formats: [], families: [],
  };
  var observer = null;

  function filterParams() {
    var p = new URLSearchParams();
    if (state.q) { p.set('q', state.q); }
    if (state.occasion) { p.set('occasion', state.occasion); }
    if (state.format) { p.set('format', state.format); }
    return p;
  }

  function syncAddress() {
    var qs = filterParams().toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '')); } catch (e) { /* the address stays as it is */ }
  }

  // ---------------------------------------------------------------------------------------- the occasions: one row

  function drawChips(occasions) {
    var sum = occasions.reduce(function (n, o) { return n + o.count; }, 0);
    // an occasion of the address stays in the row even when the search has nothing for it: else nobody would see why the page is empty
    var items = [{ key: '', name: 'Alle', count: sum }].concat(occasions);
    if (state.occasion && !occasions.some(function (o) { return o.key === state.occasion; })) { items.push({ key: state.occasion, name: state.occasion, count: 0 }); }
    var had = document.activeElement && chips.contains(document.activeElement);
    var chosen = null;
    chips.textContent = '';
    items.forEach(function (o) {
      var on = state.occasion === o.key;
      var b = el('button', { type: 'button', class: 'dt-chip' + (on ? ' is-active' : ''), 'data-occasion': o.key, 'data-count': String(o.count), 'aria-pressed': String(on), text: o.name });
      b.addEventListener('click', function () { state.occasion = o.key; reload(true); });
      chips.appendChild(b);
      if (on) { chosen = b; }
    });
    // the chosen one stands in the middle of the row (only now: a row that is still being filled cannot be scrolled that far)
    if (chosen) {
      if (had) { chosen.focus({ preventScroll: true }); }
      chips.scrollLeft = chosen.offsetLeft - (chips.clientWidth - chosen.offsetWidth) / 2;
    }
    edges();
  }

  /** The fade and the arrow at an end say that there is more behind it. */
  function edges() {
    var end = chips.scrollWidth - chips.clientWidth;
    strip.classList.toggle('has-prev', chips.scrollLeft > 4);
    strip.classList.toggle('has-next', chips.scrollLeft < end - 4);
  }
  chips.addEventListener('scroll', edges, { passive: true });
  if ('ResizeObserver' in window) { new ResizeObserver(edges).observe(chips); }
  Array.prototype.forEach.call(strip.querySelectorAll('[data-gallery-scroll]'), function (b) {
    b.addEventListener('click', function () { chips.scrollBy({ left: Number(b.getAttribute('data-gallery-scroll')) * chips.clientWidth * 0.7, behavior: 'smooth' }); });
  });

  // ---------------------------------------------------------------------------------------- the filter: the dialog and its chip

  function formatName(key) {
    var found = state.formats.filter(function (f) { return f.key.toLowerCase() === key.toLowerCase(); })[0];
    return found ? found.name : key;
  }

  function drawFormats(formats) {
    formatSelect.textContent = '';
    formatSelect.appendChild(el('option', { value: '', text: 'Alle Formate' }));
    var groups = {};
    formats.forEach(function (f) {
      var g = f.group || 'Weitere';
      if (!groups[g]) { groups[g] = el('optgroup', { label: g }); formatSelect.appendChild(groups[g]); }
      groups[g].appendChild(el('option', { value: f.key, text: f.name + ' (' + f.count + ')' }));
    });
    if (state.format && !formats.some(function (f) { return f.key === state.format; })) { formatSelect.appendChild(el('option', { value: state.format, text: formatName(state.format) })); }
    formatSelect.value = state.format;
  }

  function drawActive() {
    active.textContent = '';
    active.hidden = !state.format;
    filterButton.classList.toggle('is-active', !!state.format);
    filterCount.hidden = !state.format;
    filterCount.textContent = state.format ? '1' : '';
    if (!state.format) { return; }
    var x = el('button', { type: 'button', class: 'mat-chip__x', 'aria-label': 'Filter Format entfernen', 'data-filter-remove': 'format' }, U.icon('x'));
    x.addEventListener('click', function () { state.format = ''; reload(); filterButton.focus({ preventScroll: true }); });
    active.appendChild(el('span', { class: 'mat-chip' }, [el('span', { text: 'Format: ' + formatName(state.format) }), x]));
  }

  // ---------------------------------------------------------------------------------------- tiles

  function sectionFor(family) {
    var name = state.occasion || state.q ? '' : (family.occasion || 'Weitere');
    if (state.section && state.sectionName === name) { return state.section; }
    var grid = el('div', { class: 'dt-tg__grid' });
    var section = el('section', { class: 'dt-gallery__section', 'data-category': name }, grid);
    if (name) { section.insertBefore(el('h2', { class: 'dt-gallery__title', text: name }), grid); }
    body.appendChild(section);
    state.section = grid;
    state.sectionName = name;
    return grid;
  }

  // ---------------------------------------------------------------------------------------- loading

  function load(reset) {
    if (state.loading) { return Promise.resolve(); }
    state.loading = true;
    var seq = state.seq;
    var skip = reset ? 0 : state.skip;
    var params = filterParams();
    if (skip) { params.set('skip', String(skip)); }
    params.set('take', String(PAGE));
    return U.get(endpoint + '?' + params.toString()).then(function (result) {
      if (seq !== state.seq) { return; }
      state.loading = false;
      if (!result.ok || !result.data) {
        info.textContent = '';
        root.setAttribute('data-state', 'ready');
        U.toast('Die Vorlagen konnten nicht geladen werden. Lade die Seite neu.', 'danger');
        return;
      }
      var data = result.data;
      if (reset) {
        state.occasions = data.occasions;
        // the names of the formats stay known: a search without a hit has none, and the chip of the filter still needs its name
        data.formats.forEach(function (f) { if (!state.formats.some(function (k) { return k.key === f.key; })) { state.formats.push(f); } });
        drawChips(data.occasions);
        drawFormats(data.formats);
        drawActive();
        body.textContent = '';
        state.section = null;
        state.sectionName = null;
        state.families = [];
      }
      data.families.forEach(function (f) { sectionFor(f).appendChild(T.tile(f)); state.families.push(f); });
      state.skip = skip + data.families.length;
      state.total = data.total;
      var filtered = state.q || state.occasion || state.format;
      info.textContent = data.total === 0 ? '' : U.plural(data.total, 'Vorlage', 'Vorlagen');
      empty.hidden = data.total !== 0 || !filtered;
      none.hidden = data.total !== 0 || !!filtered;
      actions.hidden = !none.hidden;
      more.hidden = state.skip >= state.total;
      root.setAttribute('data-state', 'ready');
      root.setAttribute('data-count', String(state.skip));
      if (!more.hidden && observer) { observer.unobserve(more); observer.observe(more); }
    });
  }

  /** @param keepPlace the bar stays where it is when it is stuck to the top: the new list starts right below it, not somewhere in its middle. */
  function reload(keepPlace) {
    state.seq++;
    state.loading = false;
    root.setAttribute('data-state', 'loading');
    syncAddress();
    return load(true).then(function () { if (keepPlace !== false) { toStart(); } });
  }

  function toStart() {
    var stuck = bar.getBoundingClientRect().top;
    var start = root.getBoundingClientRect().top;
    if (scroller && start < stuck - 1) { scroller.scrollBy({ top: start - stuck, behavior: 'instant' }); }
  }

  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; }) && !more.hidden) { load(false); }
    }, { root: scroller, rootMargin: '400px' });
    observer.observe(more);
  }
  part('load').addEventListener('click', function () { load(false); });

  var timer = 0;
  function search() { clearTimeout(timer); var q = searchInput.value.trim(); if (q !== state.q) { state.q = q; reload(); } }
  searchInput.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(search, 250); });
  searchInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  filterForm.addEventListener('submit', function () {
    if (formatSelect.value !== state.format) { state.format = formatSelect.value; reload(); }
  });
  filterForm.closest('dialog').addEventListener('close', function () { formatSelect.value = state.format; });
  Array.prototype.forEach.call(document.querySelectorAll('[data-gallery-reset]'), function (b) {
    b.addEventListener('click', function () {
      state.q = '';
      state.occasion = '';
      state.format = '';
      searchInput.value = '';
      var dialog = b.closest('dialog');
      if (dialog) { window.MatUi.dialog.close(dialog, 'reset'); }
      reload();
    });
  });

  window.DtGallery = { state: state, reload: reload };
  reload(false);
})();
