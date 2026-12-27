/* MatCan: the small helpers the scripts of the shell share (the file browser, the move dialog, the menu): DOM builders, icons, requests with the antiforgery token, toasts.
   Nothing here builds markup from text: el() sets text through textContent and attributes through setAttribute; icons come from the inline sprites (#dt-i-* of the app, #mat-i-* of the toolkit).
   window.DtUi = { el, icon, toast, toastLater, csrf, get, post, upload, imagesOf, onFileDrop, problem, plural } */
(function () {
  'use strict';

  if (window.DtUi) { return; }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var LATER = 'dt-toasts';

  /** el('div', { class: 'x', text: 'hello', on: { click: fn }, 'data-id': 3 }, [children]) */
  function el(tag, props, kids) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) { return; }
      if (k === 'class') { node.className = v; }
      else if (k === 'text') { node.textContent = v; }
      else if (k === 'on') { Object.keys(v).forEach(function (ev) { node.addEventListener(ev, v[ev]); }); }
      else if (k === 'disabled') { node.disabled = !!v; }
      else { node.setAttribute(k, v === true ? '' : String(v)); }
    });
    (Array.isArray(kids) ? kids : (kids ? [kids] : [])).forEach(function (kid) { if (kid) { node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid); } });
    return node;
  }

  /** An icon of the sprite: "dt:name" and plain names both work; the app's own sprite is looked at first, then the toolkit's. */
  function icon(name, cls) {
    var bare = String(name).replace(/^dt:/, '');
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'mat-icon' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', (document.getElementById('dt-i-' + bare) ? '#dt-i-' : '#mat-i-') + bare);
    svg.appendChild(use);
    return svg;
  }

  function csrf() {
    var m = document.querySelector('meta[name="dt-csrf"]');
    return m ? m.getAttribute('content') : '';
  }

  function toast(message, tone) {
    if (window.MatUi && window.MatUi.toast) { window.MatUi.toast(message, { tone: tone || undefined }); }
  }

  /** A toast for the page that opens next (the list after an upload): it is kept for this tab of the browser and shown once. */
  function toastLater(message, tone) {
    try {
      var kept = JSON.parse(window.sessionStorage.getItem(LATER) || '[]');
      kept.push({ message: message, tone: tone || '' });
      window.sessionStorage.setItem(LATER, JSON.stringify(kept));
    } catch (e) { /* no storage (a private window): the list shows the result anyway */ }
  }

  function showKept() {
    var kept = [];
    try { kept = JSON.parse(window.sessionStorage.getItem(LATER) || '[]'); window.sessionStorage.removeItem(LATER); } catch (e) { return; }
    kept.forEach(function (t) { toast(t.message, t.tone); });
  }

  /** The sentence for a failed request: the server's message, or one for the status. */
  function problem(result) {
    if (result && result.data && result.data.error) { return result.data.error; }
    var s = result ? result.status : 0;
    if (s === 0) { return say('Keine Verbindung. Versuche es gleich noch einmal.'); }
    if (s === 403) { return say('Dafür fehlt dir die Berechtigung.'); }
    if (s === 404) { return say('Das gibt es nicht (mehr).'); }
    return say('Das hat nicht geklappt (Fehler {0}).', s);
  }

  function read(response) {
    return response.json().catch(function () { return null; }).then(function (data) { return { ok: response.ok, status: response.status, data: data }; });
  }

  /** GET -> { ok, status, data }; never rejects. */
  function get(url) {
    return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(read).catch(function () { return { ok: false, status: 0, data: null }; });
  }

  /** POST with a JSON body -> { ok, status, data }; never rejects. */
  function post(url, body) {
    return fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', RequestVerificationToken: csrf() },
      body: JSON.stringify(body || {}),
    }).then(read).catch(function () { return { ok: false, status: 0, data: null }; });
  }

  /** Uploads files to /api/assets/upload into an area and folder; onProgress(0..1). Resolves { uploaded: [], errors: [{ fileName, error }] }. */
  function upload(files, target, onProgress) {
    return new Promise(function (resolve) {
      var form = new FormData();
      files.forEach(function (f) { form.append('files', f, f.name || ''); });
      if (target && target.spaceId) { form.append('spaceId', String(target.spaceId)); }
      if (target && target.folderId) { form.append('folderId', String(target.folderId)); }
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/assets/upload');
      xhr.setRequestHeader('RequestVerificationToken', csrf());
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.upload.addEventListener('progress', function (e) { if (e.lengthComputable && onProgress) { onProgress(e.loaded / e.total); } });
      xhr.addEventListener('load', function () {
        var data = null;
        try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch (e) { data = null; }
        data = data || {};
        if (xhr.status === 403) { resolve({ uploaded: [], errors: [{ fileName: '', error: say('Du darfst hier nichts hochladen.') }] }); return; }
        if (xhr.status === 404) { resolve({ uploaded: [], errors: [{ fileName: '', error: say('Dieser Ordner ist nicht mehr da.') }] }); return; }
        resolve({ uploaded: data.uploaded || [], errors: data.errors && data.errors.length ? data.errors : (data.uploaded && data.uploaded.length ? [] : [{ fileName: '', error: data.error || say('Der Upload ist fehlgeschlagen.') }]) });
      });
      xhr.addEventListener('error', function () { resolve({ uploaded: [], errors: [{ fileName: '', error: say('Keine Verbindung: Die Dateien konnten nicht hochgeladen werden.') }] }); });
      xhr.send(form);
    });
  }

  /** The images among chosen or dropped files; says what was left out. */
  function imagesOf(files) {
    var images = files.filter(function (f) { return /^image\//.test(f.type) || /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name || ''); });
    if (!images.length) { toast(say('Das sind keine Bilder (PNG, JPG, GIF, WebP oder SVG).'), 'warning'); }
    else if (images.length < files.length) { toast(say('{0} Datei(en) übersprungen: Es sind keine Bilder.', files.length - images.length), 'warning'); }
    return images;
  }

  /**
   * Files dragged from the computer onto the page, anywhere: on.start() when they come in, on.over(event) while they move, on.end() when they leave or are let go, on.drop(files, event).
   * The browser must never open a dropped file instead of the app, so the whole document takes them. A dialog lies above the page and has its own places for files (the prompt of the assistant
   * takes them as attachments): what is dropped there never goes to the page as well.
   */
  function onFileDrop(on) {
    var depth = 0;
    var hasFiles = function (ev) { var t = ev.dataTransfer && ev.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; };
    var taken = function (ev) { return ev.defaultPrevented || !!(ev.target && ev.target.closest && ev.target.closest('dialog, [data-ai-create]')); };
    document.addEventListener('dragenter', function (ev) { if (!hasFiles(ev)) { return; } var other = taken(ev); ev.preventDefault(); depth++; if (other) { if (on.end) { on.end(); } } else if (on.start) { on.start(); } });
    document.addEventListener('dragover', function (ev) { if (!hasFiles(ev)) { return; } var other = taken(ev); ev.preventDefault(); if (other) { return; } if (ev.dataTransfer) { ev.dataTransfer.dropEffect = 'copy'; } if (on.over) { on.over(ev); } });
    document.addEventListener('dragleave', function (ev) { if (!hasFiles(ev)) { return; } depth = Math.max(0, depth - 1); if (depth === 0 && on.end) { on.end(); } });
    document.addEventListener('drop', function (ev) {
      if (!hasFiles(ev)) { return; }
      var other = taken(ev);
      ev.preventDefault();
      depth = 0;
      if (on.end) { on.end(); }
      if (other) { return; }
      var files = Array.prototype.slice.call(ev.dataTransfer.files || []);
      if (files.length) { on.drop(files, ev); }
    });
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  window.DtUi = { el: el, icon: icon, toast: toast, toastLater: toastLater, csrf: csrf, get: get, post: post, upload: upload, imagesOf: imagesOf, onFileDrop: onFileDrop, problem: problem, plural: plural };

  // the toolkit draws the toasts and may be loaded after this file
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', showKept); } else { showKept(); }
})();
