/* MatCan: the "Teilen" dialog (docs/PLAN-PLATFORM.md section 1.6). ONE entry point for everybody - the editor, the menus of the file browser, the folder header, server-rendered buttons:

     window.DtShare.open({ kind: 'design'|'folder'|'datalist'|'outputjob', id, name })  ->  Promise<{ changed }> (resolves when the dialog closes)
     <button data-share-open data-share-kind="design" data-share-id="12" data-share-name="Flyer">   (the same, without script of your own)

   What it shows comes from GET /api/share/{kind}/{id}: who has access (owner, team members, shares with people and teams, shares inherited through a folder, read only with a link to that folder's
   dialog), the link of the item and what THIS person may do (canShare, canLink, publicLinksAllowed ...). The dialog shows what the API allows and the API enforces it: View cannot share, Edit shares with
   people and teams up to Edit but sets no links, Manage does everything. Search (at least two characters, debounced) fills chips; "Teilen" posts one share per chip. Link: only people with access / every
   signed-in person with the link (ansehen or bearbeiten) / public (designs and folders, when the administrator allows it; download allowed, expiry date); copy; reset. Open access requests of the item
   (Manage) are granted or declined here. Everything is built with DOM APIs (no innerHTML); names and messages of other people only go through textContent. After a change the event
   `dt:share-changed` ({ kind, id }) is fired on window. Also exposed for the editor: DtShare.avatar(name, { color, size }), DtShare.initials(name), DtShare.request(method, url, body).
   In the window of a program (docs/HOST.md, "Dialogs, questions and menus") the window draws the dialog: describe(), pressed() and filled() at the end say what is in it and take what somebody does. */
(function () {
  'use strict';

  if (window.DtShare) { return; }

  var doc = document;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var KIND_LABEL = { design: say('Design'), folder: say('Ordner'), datalist: say('Datenliste'), outputjob: say('Serienausgabe') };
  var ROLE_LABEL = { Owner: say('Inhaber'), Admin: say('Admin'), Editor: say('Bearbeiter'), Viewer: say('Betrachter') };
  var PERM_LABEL = { view: say('Kann ansehen'), edit: say('Kann bearbeiten'), manage: say('Kann verwalten') };
  var MEMBERS_SHOWN = 4;
  var seq = 0;

  // ================================================================================================ small helpers

  /** el('div', { class, text, 'aria-label': ..., hidden: true }, [children]); attribute values false/null/undefined are left out. */
  function el(tag, attrs, kids) {
    var node = doc.createElement(tag);
    Object.keys(attrs || {}).forEach(function (name) {
      var v = attrs[name];
      if (v === false || v === null || v === undefined) { return; }
      if (name === 'text') { node.textContent = v; } else if (name === 'class') { node.className = v; } else { node.setAttribute(name, v === true ? '' : String(v)); }
    });
    (kids || []).forEach(function (k) { if (k) { node.appendChild(typeof k === 'string' ? doc.createTextNode(k) : k); } });
    return node;
  }

  function icon(name, cls) {
    var svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'mat-icon' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = doc.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', (doc.getElementById('dt-i-' + name) ? '#dt-i-' : '#mat-i-') + name);
    svg.appendChild(use);
    return svg;
  }

  function csrf() {
    var meta = doc.querySelector('meta[name="dt-csrf"]');
    return meta ? meta.getAttribute('content') : '';
  }

  /** Resolves { ok, status, data } for any answer; a lost connection is a message, never a rejection. */
  function request(method, url, body) {
    var headers = { Accept: 'application/json' };
    var init = { method: method, credentials: 'same-origin', headers: headers };
    if (method !== 'GET') { headers.RequestVerificationToken = csrf(); }
    if (body !== undefined && body !== null) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch(url, init).then(function (r) {
      return r.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        return { ok: r.ok, status: r.status, data: data };
      });
    }, function () { return { ok: false, status: 0, data: { error: say('Keine Verbindung. Versuche es gleich noch einmal.') } }; });
  }

  function messageOf(res) {
    if (res.data && res.data.error) { return res.data.error; }
    if (res.status === 403) { return say('Dafür fehlt dir die Berechtigung.'); }
    if (res.status === 404) { return say('Das gibt es nicht (mehr).'); }
    return say('Das hat nicht geklappt (Fehler {0}).', res.status);
  }

  function toast(message, tone) {
    if (window.MatUi && window.MatUi.toast) { window.MatUi.toast(message, { tone: tone || undefined }); }
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) { return '?'; }
    var first = Array.from(parts[0])[0] || '?';
    var last = parts.length > 1 ? (Array.from(parts[parts.length - 1])[0] || '') : '';
    return (first + last).toUpperCase();
  }

  function hueOf(text) {
    var h = 0;
    for (var i = 0; i < text.length; i++) { h = (h * 31 + text.charCodeAt(i)) % 360; }
    return h;
  }

  /** The colour of a person: hsl(hue 42% 36%) as #rrggbb. */
  function colourOf(name) {
    var h = hueOf(String(name || ''));
    return '#' + [0, 8, 4].map(function (n) {
      var k = (n + h / 30) % 12;
      return Math.round(255 * (0.36 - 0.42 * 0.36 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
    }).join('');
  }

  /** A round avatar with the initials. options: color (#rrggbb: a team), size ('sm'), team (a group icon instead of initials). The colour goes through the CSSOM. */
  function avatar(name, options) {
    var o = options || {};
    var node = el('span', { class: 'mat-avatar dt-sh-av' + (o.size === 'sm' ? ' mat-avatar--sm' : '') + (o.team ? ' dt-sh-av--team' : ''), 'aria-hidden': 'true' });
    if (o.team) { node.appendChild(icon('users')); } else { node.textContent = initials(name); }
    node.style.setProperty('--dt-av', o.color || colourOf(name));
    return node;
  }

  function dateInputValue(iso) {
    if (!iso) { return ''; }
    var d = new Date(iso);
    if (isNaN(d.getTime())) { return ''; }
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /** The date typed into the field as the end of that day in the person's time zone, as an ISO string for the API. */
  function endOfDayIso(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!m) { return null; }
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).toISOString();
  }

  function linkUrl(token) { return (document.documentElement.getAttribute('data-origin') || window.location.origin) + '/s/' + token; }

  function normKind(kind) {
    var k = String(kind || '').toLowerCase().replace('-', '');
    return k === 'output' ? 'outputjob' : k;
  }

  // ================================================================================================ the dialog

  function open(options) {
    var o = options || {};
    var kind = normKind(o.kind);
    var id = Number(o.id);
    if (!KIND_LABEL[kind] || !id) { toast(say('Dieses Element lässt sich nicht teilen.'), 'danger'); return Promise.resolve({ changed: false }); }
    var base = '/api/share/' + kind + '/' + id;
    var uid = ++seq;
    var state = { info: null, chips: [], results: [], active: -1, requests: [], membersOpen: false, changed: false, query: '', searchSeq: 0, link: null };
    var name = o.name || '';

    var dlg = el('dialog', { class: 'mat-dialog mat-dialog--lg dt-share', 'data-static': '', 'aria-labelledby': 'dt-sh-title-' + uid });
    var title = el('h2', { class: 'mat-dialog__title', id: 'dt-sh-title-' + uid, text: name ? say('„{0}“ teilen', name) : say('{0} teilen', KIND_LABEL[kind]) });
    var closeX = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'aria-label': say('Schließen'), 'data-dialog-close': '' }, [icon('x')]);
    var body = el('div', { class: 'mat-dialog__body dt-share__body' });
    var doneButton = el('button', { type: 'button', class: 'mat-btn mat-btn--primary', 'data-dialog-close': '' }, [el('span', { text: say('Fertig') })]);
    var form = el('form', { class: 'mat-dialog__form', method: 'dialog' }, [
      el('div', { class: 'mat-dialog__head' }, [icon('share-2'), title, closeX]),
      body,
      el('div', { class: 'mat-dialog__foot' }, [el('div', { class: 'mat-btn-row mat-btn-row--plain' }, [doneButton])]),
    ]);
    dlg.appendChild(form);
    form.addEventListener('submit', function (ev) { ev.preventDefault(); });

    // ---- the parts of the body: the loading line, then the sections
    var loading = el('div', { class: 'dt-sh-loading', role: 'status' }, [el('span', { class: 'mat-spinner', 'aria-hidden': 'true' }), el('span', { text: say('Wird geladen …') })]);
    var addBox = el('section', { class: 'dt-sh-sec dt-sh-add', 'aria-label': say('Personen oder Teams hinzufügen'), hidden: true });
    var hintBox = el('p', { class: 'mat-muted dt-sh-hint', hidden: true });
    var peopleBox = el('section', { class: 'dt-sh-sec', 'aria-label': say('Personen mit Zugriff'), hidden: true });
    var linkBox = el('section', { class: 'dt-sh-sec dt-sh-link', 'aria-label': say('Link'), hidden: true });
    var requestBox = el('section', { class: 'dt-sh-sec', 'aria-label': say('Zugriffsanfragen'), hidden: true });
    body.appendChild(loading);
    [addBox, hintBox, peopleBox, linkBox, requestBox].forEach(function (b) { body.appendChild(b); });

    // ---- add: chips, search, permission, message, button
    var chipsEl = el('span', { class: 'dt-sh-chips' });
    var search = el('input', {
      type: 'text', class: 'dt-sh-search', id: 'dt-sh-q-' + uid, role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'dt-sh-list-' + uid,
      placeholder: say('Name oder E-Mail-Adresse'), autocomplete: 'off', spellcheck: 'false', 'aria-label': say('Personen oder Teams hinzufügen'),
    });
    var field = el('div', { class: 'dt-sh-field' }, [chipsEl, search]);
    var list = el('ul', { class: 'dt-sh-results', id: 'dt-sh-list-' + uid, role: 'listbox', 'aria-label': say('Treffer'), hidden: true });
    var searchWrap = el('div', { class: 'dt-sh-searchwrap' }, [field, list]);
    var permSelect = el('select', { class: 'mat-select', id: 'dt-sh-perm-' + uid, 'aria-label': say('Berechtigung') }, [
      el('option', { value: 'view', text: PERM_LABEL.view }), el('option', { value: 'edit', text: PERM_LABEL.edit })]);
    var message = el('input', { type: 'text', class: 'mat-input', id: 'dt-sh-msg-' + uid, placeholder: say('Nachricht hinzufügen (optional)'), maxlength: '300', autocomplete: 'off', 'aria-label': say('Nachricht (optional)') });
    var shareButton = el('button', { type: 'button', class: 'mat-btn mat-btn--primary dt-sh-go', disabled: true }, [icon('user-plus'), el('span', { text: say('Teilen') })]);
    var addError = el('p', { class: 'mat-field__error dt-sh-error', role: 'alert', hidden: true });
    addBox.appendChild(el('label', { class: 'mat-label dt-sh-label', for: 'dt-sh-q-' + uid, text: say('Personen oder Teams hinzufügen') }));
    addBox.appendChild(searchWrap);
    addBox.appendChild(el('div', { class: 'dt-sh-addrow' }, [permSelect, message, shareButton]));
    addBox.appendChild(addError);

    function showError(box, text) { box.textContent = text || ''; box.hidden = !text; }

    // ---- search (debounced, at least two characters)
    var timer = 0;

    function closeList() {
      list.hidden = true;
      search.setAttribute('aria-expanded', 'false');
      search.removeAttribute('aria-activedescendant');
      state.active = -1;
    }

    function shownResults() {
      return state.results.filter(function (r) { return !state.chips.some(function (c) { return c.type === r.type && c.id === r.id; }); });
    }

    function setActive(index) {
      var items = list.querySelectorAll('[role="option"]');
      state.active = items.length ? (index + items.length) % items.length : -1;
      items.forEach(function (li, i) { li.setAttribute('aria-selected', String(i === state.active)); li.classList.toggle('is-active', i === state.active); });
      if (state.active >= 0) { search.setAttribute('aria-activedescendant', items[state.active].id); items[state.active].scrollIntoView({ block: 'nearest' }); } else { search.removeAttribute('aria-activedescendant'); }
    }

    function hasAccess(r) {
      return state.info && state.info.entries.some(function (e) { return (r.type === 'team' ? e.spaceId === r.id && e.kind === 'team' : e.userId === r.id) && !e.inherited && e.shareId; });
    }

    function renderResults() {
      list.textContent = '';
      var items = shownResults();
      if (!items.length) {
        if (state.query.length >= 2) {
          list.appendChild(el('li', { class: 'dt-sh-results__empty', role: 'presentation', text: say('Niemanden gefunden.') }));
          list.hidden = false;
          search.setAttribute('aria-expanded', 'true');
        } else { closeList(); }
        state.active = -1;
        return;
      }
      items.forEach(function (r, i) {
        var li = el('li', { class: 'dt-sh-option', role: 'option', id: 'dt-sh-opt-' + uid + '-' + i, 'aria-selected': 'false' }, [
          avatar(r.name, { color: r.type === 'team' ? r.color : null, team: r.type === 'team', size: 'sm' }),
          el('span', { class: 'dt-sh-option__text' }, [el('span', { class: 'dt-sh-option__name', text: r.name }), el('span', { class: 'dt-sh-option__sub', text: r.type === 'team' ? say('Team') : (r.email || '') })]),
          hasAccess(r) ? el('span', { class: 'dt-sh-option__tag', text: say('hat Zugriff') }) : null,
        ]);
        li.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });   // keep the focus in the field
        li.addEventListener('click', function () { pick(r); });
        list.appendChild(li);
      });
      list.hidden = false;
      search.setAttribute('aria-expanded', 'true');
      setActive(0);
    }

    function runSearch() {
      var q = search.value.trim();
      state.query = q;
      if (q.length < 2) { state.results = []; closeList(); return; }
      var mine = ++state.searchSeq;
      request('GET', '/api/share/search?q=' + encodeURIComponent(q)).then(function (res) {
        if (mine !== state.searchSeq || state.query !== q) { return; }
        state.results = res.ok && Array.isArray(res.data) ? res.data : [];
        if (!res.ok) { showError(addError, messageOf(res)); }
        renderResults();
      });
    }

    function pick(r) {
      if (!state.chips.some(function (c) { return c.type === r.type && c.id === r.id; })) { state.chips.push(r); }
      search.value = '';
      state.query = '';
      state.results = [];
      showError(addError, '');
      closeList();
      renderChips();
      search.focus();
    }

    function renderChips() {
      chipsEl.textContent = '';
      state.chips.forEach(function (c, i) {
        var x = el('button', { type: 'button', class: 'dt-sh-chip__x', 'aria-label': say('{0} entfernen', c.name) }, [icon('x')]);
        x.addEventListener('click', function () { state.chips.splice(i, 1); renderChips(); search.focus(); });
        chipsEl.appendChild(el('span', { class: 'dt-sh-chip' }, [avatar(c.name, { color: c.type === 'team' ? c.color : null, team: c.type === 'team', size: 'sm' }), el('span', { class: 'dt-sh-chip__name', text: c.name }), x]));
      });
      shareButton.disabled = !state.chips.length;
    }

    search.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(runSearch, 250); });
    search.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (list.hidden) { return; }
        ev.preventDefault();
        setActive(state.active + (ev.key === 'ArrowDown' ? 1 : -1));
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        var items = shownResults();
        if (!list.hidden && state.active >= 0 && items[state.active]) { pick(items[state.active]); } else if (!search.value && state.chips.length) { share(); }
      } else if (ev.key === 'Escape') {
        if (!list.hidden) { ev.preventDefault(); ev.stopPropagation(); closeList(); }
      } else if (ev.key === 'Backspace' && !search.value && state.chips.length) {
        state.chips.pop();
        renderChips();
      }
    });
    search.addEventListener('blur', function () { setTimeout(closeList, 120); });
    field.addEventListener('click', function () { search.focus(); });

    // ---- share: one POST per chip
    function share() {
      if (!state.chips.length || shareButton.disabled) { return Promise.resolve(); }
      var chips = state.chips.slice();
      var permission = permSelect.value;
      var text = message.value.trim();
      shareButton.disabled = true;
      shareButton.setAttribute('aria-busy', 'true');
      showError(addError, '');
      var failed = [];
      var done = [];
      var chain = Promise.resolve();
      chips.forEach(function (c) {
        chain = chain.then(function () {
          var payload = { permission: permission, message: text || null };
          payload[c.type === 'team' ? 'teamId' : 'userId'] = c.id;
          return request('POST', base, payload).then(function (res) {
            if (res.ok) { done.push(c); } else { failed.push(c.name + ': ' + messageOf(res)); }
          });
        });
      });
      return chain.then(function () {
        shareButton.removeAttribute('aria-busy');
        state.chips = state.chips.filter(function (c) { return !done.some(function (d) { return d.type === c.type && d.id === c.id; }); });
        renderChips();
        if (done.length) {
          state.changed = true;
          message.value = '';
          toast(say('Geteilt mit {0}{1}.', done.map(function (d) { return d.name; }).slice(0, 3).join(', '), done.length > 3 ? say(' und {0} weiteren', done.length - 3) : ''), 'success');
          window.dispatchEvent(new CustomEvent('dt:share-changed', { detail: { kind: kind, id: id } }));
        }
        showError(addError, failed.join(' '));
        return reload();
      });
    }
    shareButton.addEventListener('click', share);
    message.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); share(); } });

    /** What was asked of the server is done or not: what went wrong is told, and the dialog shows how it is now. */
    function settled(res, failed) {
      if (!res.ok) { failed(messageOf(res)); } else {
        state.changed = true;
        window.dispatchEvent(new CustomEvent('dt:share-changed', { detail: { kind: kind, id: id } }));
      }
      return reload();
    }
    function tellFailed(text) { toast(text, 'danger'); }

    // ---- people with access
    function isMine(entry) { return !!entry.shareId && entry.canChange && !entry.inherited; }
    function roleOf(entry) { return entry.kind === 'owner' ? say('Inhaber') : (entry.role ? ROLE_LABEL[entry.role] || entry.role : permissionText(entry)); }
    function setPermission(entry, chosen) { return request('POST', base + '/change', { shareId: entry.shareId, permission: chosen }).then(function (res) { return settled(res, tellFailed); }); }
    function takeAway(entry) { return request('POST', base + '/remove', { shareId: entry.shareId }).then(function (res) { return settled(res, tellFailed); }); }
    function openFolder(entry) { return open({ kind: 'folder', id: entry.viaFolderId, name: entry.viaFolderName }).then(reload); }

    function permissionText(entry) { return PERM_LABEL[entry.permission] || entry.permission; }

    function personRow(entry) {
      var isTeam = entry.kind === 'team';
      var sub = entry.inherited ? '' : (isTeam ? say('Team') : (entry.email || ''));
      var textBox = el('div', { class: 'dt-sh-row__text' }, [el('span', { class: 'dt-sh-row__name', text: entry.name }), sub ? el('span', { class: 'dt-sh-row__sub', text: sub }) : null]);
      if (entry.inherited) {
        var via = el('button', { type: 'button', class: 'dt-sh-via', title: say('Das Teilen dieses Ordners öffnen') }, [icon('folder'), el('span', { text: say('über Ordner „{0}“', entry.viaFolderName || '') })]);
        via.addEventListener('click', function () { openFolder(entry); });
        textBox.appendChild(el('span', { class: 'dt-sh-row__sub dt-sh-row__sub--wrap' }, [isTeam ? say('Team · ') : (entry.email ? entry.email + ' · ' : ''), via]));
      }
      var right;
      if (isMine(entry)) {
        right = el('select', { class: 'mat-select mat-select--sm dt-sh-row__perm', 'aria-label': say('Berechtigung von {0}', entry.name) }, [
          el('option', { value: 'view', text: PERM_LABEL.view }), el('option', { value: 'edit', text: PERM_LABEL.edit })]);
        right.value = entry.permission;
        right.addEventListener('change', function () { right.disabled = true; setPermission(entry, right.value); });
      } else {
        right = el('span', { class: 'dt-sh-row__role', text: roleOf(entry) });
      }
      var remove = null;
      if (isMine(entry)) {
        remove = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm dt-sh-row__x', 'aria-label': say('Zugriff von {0} entfernen', entry.name), title: say('Zugriff entfernen') }, [icon('x')]);
        remove.addEventListener('click', function () { remove.disabled = true; takeAway(entry); });
      }
      return el('li', { class: 'dt-sh-row' + (entry.inherited ? ' is-inherited' : '') }, [avatar(entry.name, { color: isTeam ? entry.color : null, team: isTeam }), textBox, right, remove]);
    }

    function renderPeople() {
      var info = state.info;
      peopleBox.textContent = '';
      peopleBox.appendChild(el('h3', { class: 'dt-sh-h', text: say('Personen mit Zugriff') }));
      var ul = el('ul', { class: 'dt-sh-rows' });
      var members = info.entries.filter(function (e) { return e.kind === 'member'; });
      var owners = info.entries.filter(function (e) { return e.kind === 'owner'; });
      var others = info.entries.filter(function (e) { return e.kind !== 'member' && e.kind !== 'owner'; });
      owners.forEach(function (e) { ul.appendChild(personRow(e)); });
      if (members.length) {
        ul.appendChild(el('li', { class: 'dt-sh-caption', text: say('Mitglieder von „{0}“', info.spaceName || say('Team')) }));
        var shown = state.membersOpen ? members : members.slice(0, MEMBERS_SHOWN);
        shown.forEach(function (e) { ul.appendChild(personRow(e)); });
        if (members.length > MEMBERS_SHOWN) {
          var more = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm dt-sh-more', text: state.membersOpen ? say('Weniger anzeigen') : say('Alle {0} Mitglieder anzeigen', members.length) });
          more.addEventListener('click', function () { state.membersOpen = !state.membersOpen; renderPeople(); });
          ul.appendChild(el('li', { class: 'dt-sh-morerow' }, [more]));
        }
      }
      if (others.length) {
        if (members.length || owners.length) { ul.appendChild(el('li', { class: 'dt-sh-caption', text: say('Geteilt mit') })); }
        others.forEach(function (e) { ul.appendChild(personRow(e)); });
      }
      peopleBox.appendChild(ul);
      if (!others.length) { peopleBox.appendChild(el('p', { class: 'mat-muted dt-sh-none', text: say('Noch mit niemandem geteilt.') })); }
    }

    // ---- the link
    var linkError = el('p', { class: 'mat-field__error dt-sh-error', role: 'alert', hidden: true });

    /** What the controls of the link say now: a change made a moment ago has not come back through reload() yet. */
    function linkNow(link) {
      return {
        audience: !link ? 'none' : (link.audience === 'Public' ? 'public' : 'signedin'), permission: link ? link.permission.toLowerCase() : 'view',
        download: !!(link && link.allowDownload), expires: link ? dateInputValue(link.expires) : '',
      };
    }

    /** what: { audience: 'none'|'signedin'|'public', permission, download, expires }, only what has changed. */
    function changeLink(what) {
      var now = Object.assign(state.link, what);
      var isPublic = now.audience === 'public';
      showError(linkError, '');
      var asked = now.audience === 'none' ? request('POST', base + '/link/revoke')
        : request('POST', base + '/link', { audience: isPublic ? 'Public' : 'SignedIn', permission: isPublic ? 'view' : now.permission, allowDownload: isPublic && now.download, expires: endOfDayIso(now.expires) });
      return asked.then(function (res) { return settled(res, function (text) { showError(linkError, text); }); });
    }

    function resetLink() {
      var ask = window.MatUi && window.MatUi.confirm
        ? window.MatUi.confirm(say('Der bisherige Link funktioniert danach nicht mehr. Alle bekommen einen neuen Link, wenn du ihn weitergibst. Fortfahren?'), { title: say('Link zurücksetzen?'), ok: say('Zurücksetzen'), danger: true })
        : Promise.resolve(true);
      return ask.then(function (yes) {
        if (!yes) { return null; }
        return request('POST', base + '/link/reset').then(function (res) {
          if (res.ok) { toast(say('Der Link ist neu. Der alte funktioniert nicht mehr.'), 'success'); }
          return settled(res, function (text) { showError(linkError, text); });
        });
      });
    }

    function audiences() {
      return [['none', say('Nur Personen mit Zugriff')], ['signedin', say('Alle Angemeldeten mit dem Link')]].concat(canBePublic ? [['public', say('Öffentlich – jeder mit dem Link kann ansehen')]] : []);
    }
    function grants(link) { return link.grantCount === 1 ? say('1 Person hat den Link geöffnet.') : say('{0} Personen haben den Link geöffnet.', link.grantCount); }
    var canBePublic = kind === 'design' || kind === 'folder';
    var NO_LINK = say('Nur wer dieses Element verwaltet, kann einen Link einrichten.');
    var NOT_PUBLIC = say('Öffentliche Links hat der Administrator ausgeschaltet.');
    var EXPIRED = say('Dieser Link ist abgelaufen. Wähle ein neues Datum oder lösche das Datum.');
    var WITHOUT = say('Ohne Link kommen nur die Personen oben ans Element.');

    function copyLink(input) {
      var text = input.value;
      var fallback = function () {
        input.focus();
        input.select();
        var ok = false;
        try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
        toast(ok ? say('Link kopiert.') : say('Markiere den Link und kopiere ihn mit Strg+C.'), ok ? 'success' : 'warning');
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast(say('Link kopiert.'), 'success'); }, fallback);
      } else { fallback(); }
    }

    function renderLink() {
      var info = state.info;
      linkBox.textContent = '';
      linkBox.appendChild(el('h3', { class: 'dt-sh-h' }, [icon('globe'), el('span', { text: say('Link') })]));
      if (!info.canLink) {
        linkBox.appendChild(el('p', { class: 'mat-muted dt-sh-none', text: NO_LINK }));
        return;
      }
      var link = info.link;
      state.link = linkNow(link);
      var current = state.link.audience;
      var select = el('select', { class: 'mat-select', id: 'dt-sh-aud-' + uid, 'aria-label': say('Wer den Link nutzen kann') },
        audiences().map(function (a) { return el('option', { value: a[0], text: a[1], disabled: a[0] === 'public' && !info.publicLinksAllowed }); }));
      select.value = current;
      select.addEventListener('change', function () { select.disabled = true; changeLink({ audience: select.value }); });
      linkBox.appendChild(select);
      if (canBePublic && !info.publicLinksAllowed) { linkBox.appendChild(el('p', { class: 'mat-muted dt-sh-none', text: NOT_PUBLIC })); }

      if (current !== 'none') {
        if (current === 'signedin') {
          var permField = el('select', { class: 'mat-select mat-select--sm', id: 'dt-sh-lp-' + uid, 'aria-label': say('Berechtigung für Angemeldete mit dem Link') }, [
            el('option', { value: 'view', text: say('Kann ansehen') }), el('option', { value: 'edit', text: say('Kann bearbeiten') })]);
          permField.value = state.link.permission;
          permField.addEventListener('change', function () { changeLink({ permission: permField.value }); });
          linkBox.appendChild(el('div', { class: 'dt-sh-opt' }, [el('label', { class: 'dt-sh-opt__label', for: 'dt-sh-lp-' + uid, text: say('Berechtigung') }), permField]));
        } else {
          var sw = el('input', { type: 'checkbox', id: 'dt-sh-dl-' + uid });
          sw.checked = state.link.download;
          sw.addEventListener('change', function () { changeLink({ download: sw.checked }); });
          linkBox.appendChild(el('div', { class: 'dt-sh-opt' }, [el('label', { class: 'mat-switch', for: 'dt-sh-dl-' + uid }, [sw, el('span', { class: 'mat-switch__track' }), el('span', { text: say('Herunterladen erlauben') })])]));
        }
        var dateInput = el('input', { type: 'date', class: 'mat-input mat-input--sm dt-sh-date', id: 'dt-sh-exp-' + uid, value: state.link.expires || null, 'aria-label': say('Gültig bis') });
        dateInput.addEventListener('change', function () { changeLink({ expires: dateInput.value }); });
        linkBox.appendChild(el('div', { class: 'dt-sh-opt' }, [el('label', { class: 'dt-sh-opt__label', for: 'dt-sh-exp-' + uid, text: say('Gültig bis (optional)') }), dateInput]));
        if (link.expired) {
          linkBox.appendChild(el('div', { class: 'mat-alert mat-alert--warning dt-sh-expired', role: 'status' }, [icon('alert'), el('div', { class: 'mat-alert__body', text: EXPIRED })]));
        }

        var url = el('input', { type: 'text', class: 'mat-input dt-sh-url', id: 'dt-sh-url-' + uid, readonly: true, value: linkUrl(link.token), 'aria-label': say('Link') });
        url.addEventListener('focus', function () { url.select(); });
        var copy = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary dt-sh-copy' }, [icon('copy'), el('span', { text: say('Link kopieren') })]);
        copy.addEventListener('click', function () { copyLink(url); });
        linkBox.appendChild(el('div', { class: 'dt-sh-urlrow' }, [url, copy]));

        var reset = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm dt-sh-reset' }, [icon('refresh'), el('span', { text: say('Link zurücksetzen') })]);
        reset.addEventListener('click', resetLink);
        var meta = el('div', { class: 'dt-sh-linkmeta' }, [reset]);
        if (current === 'signedin' && link.grantCount > 0) {
          meta.appendChild(el('span', { class: 'mat-muted dt-sh-grants', text: grants(link) }));
        }
        linkBox.appendChild(meta);
      } else {
        linkBox.appendChild(el('p', { class: 'mat-muted dt-sh-none', text: WITHOUT }));
      }
      linkBox.appendChild(linkError);
    }

    // ---- open requests
    function decide(r, yes) {
      return request('POST', '/api/access-requests/' + r.id + '/decide', { grant: yes, permission: r.permission }).then(function (res) {
        if (res.ok) { toast(yes ? say('{0} hat jetzt Zugriff.', r.name) : say('Die Anfrage von {0} ist abgelehnt.', r.name), 'success'); }
        return settled(res, tellFailed);
      });
    }
    function wishOf(r) { return (r.permission === 'edit' ? say('möchte bearbeiten') : say('möchte ansehen')) + (r.email ? ' · ' + r.email : ''); }

    function renderRequests() {
      requestBox.textContent = '';
      requestBox.hidden = !state.requests.length;
      if (!state.requests.length) { return; }
      requestBox.appendChild(el('h3', { class: 'dt-sh-h' }, [icon('mail'), el('span', { text: say('Zugriffsanfragen') }), el('span', { class: 'mat-badge dt-sh-count', text: String(state.requests.length) })]));
      var ul = el('ul', { class: 'dt-sh-rows' });
      state.requests.forEach(function (r) {
        var grant = el('button', { type: 'button', class: 'mat-btn mat-btn--primary mat-btn--sm', 'aria-label': say('Zugriff für {0} gewähren', r.name) }, [el('span', { text: say('Gewähren') })]);
        var decline = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', 'aria-label': say('Anfrage von {0} ablehnen', r.name) }, [el('span', { text: say('Ablehnen') })]);
        [grant, decline].forEach(function (b) { b.addEventListener('click', function () { grant.disabled = true; decline.disabled = true; decide(r, b === grant); }); });
        ul.appendChild(el('li', { class: 'dt-sh-row dt-sh-request' }, [
          avatar(r.name),
          el('div', { class: 'dt-sh-row__text' }, [
            el('span', { class: 'dt-sh-row__name', text: r.name }),
            el('span', { class: 'dt-sh-row__sub', text: wishOf(r) }),
            r.message ? el('span', { class: 'dt-sh-request__msg', text: '„' + r.message + '“' }) : null,
          ]),
          el('div', { class: 'dt-sh-request__btns' }, [grant, decline]),
        ]));
      });
      requestBox.appendChild(ul);
    }

    // ---- loading and rendering
    function render() {
      var info = state.info;
      loading.hidden = true;
      title.textContent = say('„{0}“ teilen', info.name);
      name = info.name;
      addBox.hidden = !info.canShare;
      hintBox.hidden = info.canShare;
      if (!info.canShare) { hintBox.textContent = say('Du darfst dieses Element nur ansehen. Teilen dürfen nur Personen, die es bearbeiten können.'); }
      peopleBox.hidden = false;
      linkBox.hidden = false;
      renderPeople();
      renderLink();
      renderRequests();
    }

    function reload() {
      return request('GET', base).then(function (res) {
        if (!res.ok) {
          loading.hidden = false;
          loading.textContent = res.status === 404 ? say('Das gibt es nicht (mehr).') : messageOf(res);
          [addBox, hintBox, peopleBox, linkBox, requestBox].forEach(function (b) { b.hidden = true; });
          return null;
        }
        state.info = res.data;
        if (res.data.canLink) {
          return request('GET', '/api/access-requests?kind=' + kind + '&id=' + id).then(function (r) { state.requests = r.ok && Array.isArray(r.data) ? r.data : []; });
        }
        state.requests = [];
        return null;
      }).then(function () { if (state.info) { render(); } });
    }

    // ---- in the window of a program: what is in here, and what is asked of it (docs/HOST.md, "Dialogs, questions and menus")
    var PERMISSIONS = [{ value: 'view', text: PERM_LABEL.view }, { value: 'edit', text: PERM_LABEL.edit }];

    function somebody(key, r, more) { return Object.assign({ key: key, title: r.name, initials: initials(r.name), icon: r.team ? 'users' : null, colour: r.colour || colourOf(r.name) }, more); }
    function keyOf(r) { return r.type + ':' + r.id; }
    function found(r, more) { return somebody(keyOf(r), { name: r.name, team: r.type === 'team', colour: r.type === 'team' ? r.color : null }, more); }
    /** The same as long as it is the same share: an order may be on its way while the list changes. */
    function entryKey(e) { return [e.kind, e.shareId || '', e.userId || e.spaceId || '', e.inherited ? e.viaFolderId : ''].join(':'); }
    function entryRow(e) {
      var team = e.kind === 'team';
      return somebody(entryKey(e), { name: e.name, team: team, colour: team ? e.color : null }, {
        detail: team ? say('Team') : (e.email || null), link: e.inherited ? say('über Ordner „{0}“', e.viaFolderName || '') : null, linkTitle: e.inherited ? say('Das Teilen dieses Ordners öffnen') : null,
        text: isMine(e) ? null : roleOf(e), options: isMine(e) ? PERMISSIONS : null, value: isMine(e) ? e.permission : null,
        buttons: isMine(e) ? [{ key: 'remove', title: say('Zugriff von {0} entfernen', e.name), icon: 'x' }] : null,
      });
    }

    function describe() {
      var info = state.info;
      var out = { narrow: true, blocks: [], buttons: [{ key: 'done', text: say('Fertig'), look: 'main', off: false, aside: false }] };
      if (!loading.hidden) { out.status = loading.textContent; return out; }
      var problem = [addError, linkError].filter(function (box) { return !box.hidden; }).map(function (box) { return box.textContent; }).join(' ');
      if (problem) { out.problem = problem; }
      var add = function (kind, key, more) { out.blocks.push(Object.assign({ kind: kind, key: key }, more)); };
      var hint = function (key, text) { add('hint', key, { parts: [{ text: text }] }); };
      if (info.canShare) {
        add('heading', 'add', { title: say('Personen oder Teams hinzufügen') });
        if (state.chips.length) { add('people', 'chosen', { title: say('Ausgewählt'), look: 'chips', people: state.chips.map(function (c) { return found(c, { buttons: [{ key: 'remove', title: say('{0} entfernen', c.name), icon: 'x' }] }); }) }); }
        add('search', 'search', { title: search.placeholder, value: search.value, first: true });
        if (!list.hidden) {
          var hits = shownResults();
          if (hits.length) { add('people', 'found', { title: say('Treffer'), look: 'press', people: hits.map(function (r) { return found(r, { detail: r.type === 'team' ? say('Team') : (r.email || null), text: hasAccess(r) ? say('hat Zugriff') : null }); }) }); }
          else { hint('nobody', say('Niemanden gefunden.')); }
        }
        if (state.chips.length) {
          add('list', 'perm', { title: say('Berechtigung'), options: PERMISSIONS, value: permSelect.value });
          add('form', 'message', { form: { fields: [{ kind: 'text', key: 'text', label: '', title: say('Nachricht (optional)'), placeholder: message.placeholder, most: 300 }], values: { text: message.value }, hidden: [], off: [] } });
          add('button', 'share', { text: say('Teilen'), icon: 'user-plus', main: true, off: shareButton.disabled });
        }
      } else { hint('looks', hintBox.textContent); }

      if (state.requests.length) {
        add('heading', 'requests', { title: say('Zugriffsanfragen'), detail: String(state.requests.length) });
        add('people', 'asking', { title: say('Zugriffsanfragen'), people: state.requests.map(function (r) {
          return somebody('request:' + r.id, r, { detail: wishOf(r), note: r.message ? '„' + r.message + '“' : null, buttons: [
            { key: 'grant', text: say('Gewähren'), title: say('Zugriff für {0} gewähren', r.name), main: true }, { key: 'decline', text: say('Ablehnen'), title: say('Anfrage von {0} ablehnen', r.name) }] });
        }) });
      }

      var of = function (fits) { return info.entries.filter(fits); };
      var owners = of(function (e) { return e.kind === 'owner'; });
      var members = of(function (e) { return e.kind === 'member'; });
      var others = of(function (e) { return e.kind !== 'member' && e.kind !== 'owner'; });
      add('heading', 'people', { title: say('Personen mit Zugriff') });
      if (owners.length) { add('people', 'owners', { title: say('Inhaber'), people: owners.map(entryRow) }); }
      if (members.length) {
        add('heading', 'members', { title: say('Mitglieder von „{0}“', info.spaceName || say('Team')), small: true });
        add('people', 'member', { title: say('Mitglieder von „{0}“', info.spaceName || say('Team')), people: (state.membersOpen ? members : members.slice(0, MEMBERS_SHOWN)).map(entryRow) });
        if (members.length > MEMBERS_SHOWN) { add('button', 'all', { text: state.membersOpen ? say('Weniger anzeigen') : say('Alle {0} Mitglieder anzeigen', members.length), quiet: true }); }
      }
      if (others.length) {
        add('heading', 'others', { title: say('Geteilt mit'), small: true });
        add('people', 'other', { title: say('Geteilt mit'), people: others.map(entryRow) });
      } else { hint('none', say('Noch mit niemandem geteilt.')); }

      add('heading', 'link', { title: say('Link') });
      if (!info.canLink) { hint('nolink', NO_LINK); return out; }
      var now = state.link;
      add('list', 'audience', { title: say('Wer den Link nutzen kann'), options: audiences().filter(function (a) { return a[0] !== 'public' || info.publicLinksAllowed || now.audience === 'public'; }).map(function (a) { return { value: a[0], text: a[1] }; }), value: now.audience });
      if (canBePublic && !info.publicLinksAllowed) { hint('notpublic', NOT_PUBLIC); }
      if (!info.link || now.audience === 'none') { hint('without', WITHOUT); return out; }
      if (info.link.expired) { add('alert', 'expired', { title: EXPIRED, lines: [] }); }
      add('copy', 'url', { title: say('Link'), value: linkUrl(info.link.token), text: say('Link kopieren'), icon: 'copy', done: say('Link kopiert.') });
      if (now.audience === 'signedin') { add('list', 'linkperm', { title: say('Berechtigung für Angemeldete mit dem Link'), label: say('Berechtigung'), options: PERMISSIONS, value: now.permission }); }
      else { add('form', 'download', { form: { fields: [{ kind: 'toggle', key: 'on', label: say('Herunterladen erlauben') }], values: { on: now.download }, hidden: [], off: [] } }); }
      add('form', 'expires', { form: { fields: [{ kind: 'date', key: 'day', label: say('Gültig bis (optional)'), title: say('Gültig bis'), none: say('Kein Datum') }], values: { day: now.expires }, hidden: [], off: [] } });
      if (now.audience === 'signedin' && info.link.grantCount > 0) { hint('grants', grants(info.link)); }
      add('buttons', 'linkdo', { buttons: [{ key: 'reset', text: say('Link zurücksetzen'), icon: 'refresh' }] });
      return out;
    }

    function pressed(key, part, item) {
      var entry = item && state.info ? state.info.entries.find(function (e) { return entryKey(e) === item; }) : null;
      if (key === 'done') { window.MatUi.dialog.close(dlg, 'ok'); }
      else if (key === 'search') { if (!list.hidden && shownResults()[state.active]) { pick(shownResults()[state.active]); } }
      else if (key === 'found') { var hit = shownResults().find(function (r) { return keyOf(r) === item; }); if (hit) { pick(hit); } }
      else if (key === 'chosen') { state.chips = state.chips.filter(function (c) { return keyOf(c) !== item; }); renderChips(); }
      else if (key === 'share') { share(); }
      else if (key === 'all') { state.membersOpen = !state.membersOpen; renderPeople(); }
      else if (key === 'asking') { var asks = state.requests.find(function (r) { return 'request:' + r.id === item; }); if (asks) { decide(asks, part === 'grant'); } }
      else if (key === 'linkdo') { resetLink(); }
      else if (entry && part === 'link' && entry.inherited) { openFolder(entry); }
      else if (entry && part === 'remove' && isMine(entry)) { takeAway(entry); }
    }

    function filled(key, value, moving, item) {
      if (key === 'search') { search.value = value || ''; search.dispatchEvent(new Event('input')); }
      else if (key === 'perm') { permSelect.value = value; }
      else if (key === 'message') { message.value = value || ''; }
      else if (key === 'audience' && value !== state.link.audience) { changeLink({ audience: value }); }
      else if (key === 'linkperm') { changeLink({ permission: value }); }
      else if (key === 'download') { changeLink({ download: !!value }); }
      else if (key === 'expires') { changeLink({ expires: value || '' }); }
      else {
        var entry = state.info && state.info.entries.find(function (e) { return entryKey(e) === item; });
        if (entry && isMine(entry)) { setPermission(entry, value); }
      }
    }

    var dialogs = window.DtDesigner && window.DtDesigner.dialogs;
    if (dialogs) {
      dialogs.add(dlg, { get title() { return title.textContent; }, icon: 'share-2', of: describe, press: pressed, fill: filled });
    }

    return new Promise(function (resolve) {
      dlg.addEventListener('close', function () {
        clearTimeout(timer);
        resolve({ changed: state.changed });
        setTimeout(function () { dlg.remove(); }, 0);
      });
      doc.body.appendChild(dlg);
      if (window.MatUi && window.MatUi.dialog) { window.MatUi.dialog.open(dlg); } else if (dlg.showModal) { dlg.showModal(); }
      // on a phone the keyboard would cover the dialog: focus the field only where there is a keyboard of its own
      reload().then(function () { if (state.info && state.info.canShare && !window.matchMedia('(pointer: coarse)').matches) { search.focus({ preventScroll: true }); } });
    });
  }

  // a button with data-share-open does the same without script of its own
  doc.addEventListener('click', function (ev) {
    var trigger = ev.target && ev.target.closest ? ev.target.closest('[data-share-open]') : null;
    if (!trigger) { return; }
    ev.preventDefault();
    open({ kind: trigger.getAttribute('data-share-kind'), id: trigger.getAttribute('data-share-id'), name: trigger.getAttribute('data-share-name') || '' });
  });

  window.DtShare = { open: open, avatar: avatar, initials: initials, request: request, linkUrl: linkUrl };
})();
