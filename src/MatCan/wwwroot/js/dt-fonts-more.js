/* MatCan "Weitere Schriften" (plan 5, docs/PLAN-CATALOGS.md section 6): a dialog over the catalogue of fonts (Google Fonts).
     window.DtFontsMore.open({ designId, spaceId, onAdded(result), onClose(addedCount) })   result = { family, faces, reused, spaceId }
     window.DtFontsMore.letters(id, address) -> Promise<name>: the name the font of a preview goes by in this page
     window.DtFontsMore.available()  -> Promise<boolean>: a usable catalogue with fonts exists (the button is only shown then)
   The dialog has a search field, the categories (serifenlos, Serif, Display, Handschrift, Monospace) and a text to try the fonts with. Every family is drawn in its OWN letters: the server hands out
   a preview address (the small Latin file of the regular weight, through the thumbnail proxy of the catalogues), the script loads it as a FontFace (same origin, so the CSP stays as it is) and
   sets the font on the sample through the CSSOM. "Hinzufügen" IMPORTS the family (POST /api/catalogs/{id}/import: its regular, bold and italic faces are stored as fonts of the area of the design,
   or of the person), after which the font select and the style sheet of the page know it. Nothing here builds HTML from data: every text goes in through textContent.
   In the window of a program (docs/HOST.md, "Dialogs, questions and menus") the window draws the dialog; describe() says what is in it. */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SAMPLE = say('Zwölf Boxkämpfer jagen Viktor quer über den großen Sylter Deich');
  var counter = 0;
  var catalogPromise = null;

  function el(tag, props, kids) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) { return; }
      if (k === 'class') { node.className = v; }
      else if (k === 'text') { node.textContent = v; }
      else if (k === 'disabled') { node.disabled = !!v; }
      else { node.setAttribute(k, v === true ? '' : String(v)); }
    });
    (Array.isArray(kids) ? kids : (kids ? [kids] : [])).forEach(function (kid) { if (kid) { node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid); } });
    return node;
  }

  function icon(name) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'mat-icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', (document.getElementById('dt-i-' + name) ? '#dt-i-' : '#mat-i-') + name);
    svg.appendChild(use);
    return svg;
  }

  function csrf() { var m = document.querySelector('meta[name="dt-csrf"]'); return m ? m.getAttribute('content') : ''; }

  function toast(message, tone) { if (window.MatUi && window.MatUi.toast) { window.MatUi.toast(message, { tone: tone || undefined }); } }

  function getJson(url) {
    return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
    }, function () { return { ok: false, status: 0, data: null }; });
  }

  function postJson(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json', RequestVerificationToken: csrf() }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
    }, function () { return { ok: false, status: 0, data: null }; });
  }

  /** The catalogue with fonts the person may use (null when there is none). */
  function catalog() {
    if (!catalogPromise) {
      catalogPromise = getJson('/api/catalogs').then(function (res) {
        var list = res.ok && Array.isArray(res.data) ? res.data : [];
        return list.filter(function (c) { return (c.kinds || []).indexOf('font') >= 0; })[0] || null;
      });
    }
    return catalogPromise;
  }

  function safeHref(url) { return /^https?:\/\//i.test(String(url || '')) ? String(url) : ''; }

  /** The regular weight of a family comes through the proxy of this app. The name is made up, so nothing a provider says reaches a style. */
  var faces = {};
  function letters(id, address) {
    if (!faces[id]) {
      var name = 'dtfm-' + Object.keys(faces).length;
      faces[id] = !address || !window.FontFace ? Promise.reject(new Error('no preview')) : new window.FontFace(name, 'url("' + address + '")').load().then(function (loaded) { document.fonts.add(loaded); return name; });
      faces[id].catch(function () { delete faces[id]; });
    }
    return faces[id];
  }

  function open(options) {
    var o = options || {};
    var id = 'dt-fm-' + (++counter);
    var dialogs = window.DtDesigner && window.DtDesigner.dialogs;
    var state = { q: '', collection: '', sample: SAMPLE, page: 1, hasMore: false, loading: false, token: 0, c: null, collections: [], rows: [], failed: false };
    var dlg = el('dialog', { class: 'mat-dialog mat-dialog--xl dt-fm', 'data-static': '', 'aria-labelledby': id + '-t' });
    var close = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'aria-label': say('Schließen'), 'data-dialog-close': '' }, icon('x'));
    var head = el('div', { class: 'mat-dialog__head' }, [icon('type'), el('h2', { class: 'mat-dialog__title', id: id + '-t', text: say('Weitere Schriften') }), close]);
    var search = el('input', { type: 'search', class: 'mat-input dt-fm__search', placeholder: say('Schrift suchen'), 'aria-label': say('Schrift suchen'), autocomplete: 'off', spellcheck: 'false' });
    var sample = el('input', { type: 'text', class: 'mat-input dt-fm__sample', 'aria-label': say('Vorschautext'), autocomplete: 'off', maxlength: '80', value: SAMPLE });
    var tools = el('div', { class: 'dt-fm__tools' }, [search, sample]);
    var chips = el('div', { class: 'dt-fm__chips', role: 'group', 'aria-label': say('Arten von Schriften') });
    var list = el('ul', { class: 'dt-fm__list', 'aria-label': say('Schriften'), 'data-font-list': '' });
    var status = el('p', { class: 'dt-fm__status', role: 'status', 'aria-live': 'polite' });
    var more = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary dt-fm__more', hidden: true, text: say('Mehr laden') });
    var scroller = el('div', { class: 'dt-fm__scroll' }, [list, status, more]);
    var notice = el('p', { class: 'dt-fm__notice' });
    var body = el('div', { class: 'mat-dialog__body dt-fm__body' }, [tools, chips, scroller]);
    var done = el('button', { type: 'button', class: 'mat-btn mat-btn--primary', 'data-dialog-close': '', text: say('Fertig') });
    var foot = el('div', { class: 'mat-dialog__foot' }, el('div', { class: 'mat-btn-row mat-btn-row--plain' }, [done, notice]));
    dlg.appendChild(el('div', { class: 'mat-dialog__form' }, [head, body, foot]));
    document.body.appendChild(dlg);

    function drawChips(collections) {
      while (chips.firstChild) { chips.removeChild(chips.firstChild); }
      state.collections = [{ id: '', name: say('Alle') }].concat(collections);
      state.collections.forEach(function (c) {
        var b = el('button', { type: 'button', class: 'dt-fm__chip', 'data-collection': c.id, 'aria-pressed': String(state.collection === c.id), text: c.name });
        b.addEventListener('click', function () {
          state.collection = c.id;
          Array.prototype.forEach.call(chips.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); });
          reload();
        });
        chips.appendChild(b);
      });
    }

    function row(item) {
      var preview = el('span', { class: 'dt-fm__preview', text: state.sample });
      var add = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm dt-fm__add', 'data-add-font': item.id }, [icon('plus'), el('span', { text: say('Hinzufügen') })]);
      var li = el('li', { class: 'dt-fm__row', 'data-family': item.title }, [
        el('span', { class: 'dt-fm__name', text: item.title }),
        preview,
        add,
      ]);
      state.rows.push({ item: item, add: add });
      // the window draws the sample itself (designer.dialogs.js) and asks for the font only when the row is seen
      if (item.thumb && !dialogs) {
        letters(item.id, item.thumb).then(function (name) {
          preview.style.setProperty('font-family', '"' + name + '", sans-serif');
          preview.classList.add('is-loaded');
        }, function () { preview.classList.add('is-failed'); });
      }

      add.addEventListener('click', function () {
        if (add.disabled) { return; }
        add.disabled = true;
        add.classList.add('is-busy');
        postJson('/api/catalogs/' + encodeURIComponent(state.c.id) + '/import', { itemId: item.id, designId: o.designId || null, preferSpace: o.spaceId || null }).then(function (res) {
          add.classList.remove('is-busy');
          if (!res.ok || !res.data || res.data.kind !== 'font') {
            add.disabled = false;
            toast((res.data && res.data.error) || say('Die Schrift konnte nicht hinzugefügt werden.'), 'danger');
            return;
          }
          while (add.firstChild) { add.removeChild(add.firstChild); }
          add.appendChild(icon('check'));
          add.appendChild(el('span', { text: res.data.reused ? say('Schon da') : say('Hinzugefügt') }));
          li.classList.add('is-added');
          toast(res.data.reused ? say('„{0}“ hattest du schon.', res.data.family) : say('„{0}“ ist jetzt in deinen Schriften.', res.data.family), 'success');
          if (!res.data.reused) { added += 1; }
          if (typeof o.onAdded === 'function') { o.onAdded(res.data); }
        });
      });
      return li;
    }

    function load(append) {
      var my = state.token;
      state.loading = true;
      status.textContent = append ? '' : say('Schriften werden geladen …');
      var url = '/api/catalogs/' + encodeURIComponent(state.c.id) + '/search?q=' + encodeURIComponent(state.q) + '&collection=' + encodeURIComponent(state.collection) + '&page=' + state.page + '&perPage=24';
      return getJson(url).then(function (res) {
        if (my !== state.token) { return; }
        state.loading = false;
        if (!res.ok || !res.data) {
          status.textContent = (res.data && res.data.error) || say('Die Schriften konnten nicht geladen werden.');
          more.hidden = true;
          return;
        }
        (res.data.items || []).forEach(function (item) { list.appendChild(row(item)); });
        state.hasMore = !!res.data.hasMore;
        more.hidden = !state.hasMore;
        status.textContent = list.children.length ? '' : say('Keine Schrift gefunden. Probiere einen anderen Namen oder „Alle“.');
      });
    }

    function reload() {
      state.token++;
      state.page = 1;
      while (list.firstChild) { list.removeChild(list.firstChild); }
      state.rows = [];
      return load(false);
    }

    var timer = 0;
    search.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { state.q = search.value.trim(); reload(); }, 250); });
    sample.addEventListener('input', function () {
      state.sample = sample.value.trim() || SAMPLE;
      Array.prototype.forEach.call(list.querySelectorAll('.dt-fm__preview'), function (p) { p.textContent = state.sample; });
    });
    more.addEventListener('click', function () { if (state.hasMore && !state.loading) { state.page += 1; load(true); } });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) { if (entries.some(function (e) { return e.isIntersecting; }) && state.hasMore && !state.loading) { state.page += 1; load(true); } }, { root: scroller, rootMargin: '200px' }).observe(more);
    }
    var added = 0;
    dlg.addEventListener('close', function () { clearTimeout(timer); state.token++; setTimeout(function () { dlg.remove(); }, 0); if (typeof o.onClose === 'function') { o.onClose(added); } });
    dlg.querySelector('form, .mat-dialog__form').addEventListener('submit', function (ev) { ev.preventDefault(); });

    // ---- in the window of a program: what is in here, and what is asked of it
    var shownSample = SAMPLE;
    var sampleTimer = 0;

    function describe() {
      var blocks = [];
      if (state.c) {
        blocks.push({ kind: 'form', key: 'sample', form: { fields: [{ kind: 'text', key: 'text', label: say('Vorschautext'), title: say('Vorschautext'), most: 80 }], values: { text: sample.value }, hidden: [], off: [] } });
        if (state.collections.length > 1) { blocks.push({ kind: 'chips', key: 'collection', title: say('Arten von Schriften'), options: state.collections.map(function (c) { return { value: c.id, text: c.name }; }), value: state.collection }); }
      }
      if (state.rows.length) {
        blocks.push({ kind: 'tiles', key: 'fonts', columns: 1, look: 'sample', more: state.hasMore && !state.loading, busy: state.loading, items: state.rows.map(function (r) {
          var isAdded = r.add.disabled && !r.add.classList.contains('is-busy');
          return { key: String(r.item.id), title: r.item.title, label: r.item.title, detail: r.add.textContent, icon: isAdded ? 'check' : 'plus', off: isAdded, busy: r.add.classList.contains('is-busy'), height: 26,
            picture: r.item.thumb ? 'sample:' + r.item.id + '|' + encodeURIComponent(r.item.thumb) + '|' + shownSample : null };
        }) });
      }
      if (state.c && notice.textContent.trim()) {
        blocks.push({ kind: 'hint', key: 'notice', parts: [].map.call(notice.childNodes, function (n) { return { text: n.textContent.trim(), link: n.nodeType === 1 ? 'provider' : null }; }).filter(function (p) { return p.text; }).map(function (p, i) { return i ? { text: ' ' + p.text, link: p.link } : p; }) });
      }
      return { narrow: true, head: [{ kind: 'search', key: 'search', title: search.placeholder, value: search.value }], blocks: blocks, status: status.textContent || null, buttons: [{ key: 'done', text: done.textContent, look: 'main' }] };
    }

    if (dialogs) {
      dialogs.add(dlg, {
        title: say('Weitere Schriften'), icon: 'type', of: describe,
        press: function (key, part, item) {
          if (key === 'done') { window.MatUi.dialog.close(dlg, 'ok'); }
          if (key === 'notice' && notice.querySelector('a')) { notice.querySelector('a').click(); }
          var r = key === 'fonts' ? state.rows.find(function (x) { return String(x.item.id) === item; }) : null;
          if (r) { r.add.click(); }
        },
        fill: function (key, value, moving, item) {
          if (key === 'search') { search.value = value || ''; search.dispatchEvent(new Event('input')); }
          if (key === 'collection') { var b = [].find.call(chips.children, function (x) { return x.getAttribute('data-collection') === String(value || ''); }); if (b) { b.click(); } }
          if (key === 'sample') {
            sample.value = value || '';
            sample.dispatchEvent(new Event('input'));
            // a picture of every font: not for every letter that is typed
            clearTimeout(sampleTimer);
            sampleTimer = setTimeout(function () { shownSample = state.sample; dialogs.tell(); }, moving ? 400 : 0);
          }
        },
        more: function () { if (state.hasMore && !state.loading) { state.page += 1; load(true); } },
      });
    }

    window.MatUi.dialog.open(dlg);
    catalog().then(function (c) {
      if (!c) {
        status.textContent = say('Kein Schriftkatalog eingeschaltet. Die Administration kann ihn unter „Kataloge“ einschalten.');
        return null;
      }

      state.c = c;
      if (c.notice) { notice.textContent = c.notice; }
      if (c.provider && safeHref(c.provider.url)) {
        notice.appendChild(document.createTextNode(' '));
        notice.appendChild(el('a', { href: c.provider.url, target: '_blank', rel: 'noopener noreferrer', text: c.provider.text }));
      }

      return getJson('/api/catalogs/' + encodeURIComponent(c.id) + '/collections').then(function (res) {
        drawChips(res.ok && Array.isArray(res.data) ? res.data : []);
        return reload();
      });
    });
    search.focus();
    return { close: function () { window.MatUi.dialog.close(dlg, 'cancel'); } };
  }

  window.DtFontsMore = { open: open, letters: letters, available: function () { return catalog().then(function (c) { return !!c; }); } };

  // the page of the fonts (/Fonts) has a button: shown only when the catalogue is switched on, and the list is read again when families were added
  var button = document.querySelector('[data-fonts-more]');
  if (button) {
    window.DtFontsMore.available().then(function (yes) { button.hidden = !yes; });
    button.addEventListener('click', function () { open({ onClose: function (count) { if (count > 0) { window.location.reload(); } } }); });
  }
})();
