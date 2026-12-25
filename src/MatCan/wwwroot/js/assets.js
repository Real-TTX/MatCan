/* MatCan: the page "Bilder" (Pages/Assets/Index). Files dropped anywhere on the page are uploaded into the area the page names (data-space-id), and "Hochladen" opens the choice of files at once;
   without this script the button leads to /Assets/Upload, the page with the form. Afterwards the list is loaded again, the new pictures on top (data-after is its address without search and filter,
   so that they can be seen). The upload itself is DtUi.upload, as in Projekte. */
(function () {
  'use strict';

  var U = window.DtUi;
  var root = document.querySelector('[data-asset-upload]');
  if (!root || !U) { return; }

  var sending = false;
  var title = U.el('strong');
  var line = U.el('span');
  var fill = U.el('div', { class: 'mat-meter__fill' });
  var meter = U.el('div', { class: 'mat-meter mat-meter--sm', hidden: true }, fill);
  var cover = U.el('div', { class: 'dt-pagedrop', role: 'status', hidden: true }, U.el('div', { class: 'dt-pagedrop__card' }, [U.icon('dt:cloud-upload'), title, line, meter]));
  document.body.appendChild(cover);

  function show(text, sub) { title.textContent = text; line.textContent = sub; cover.hidden = false; }

  function send(files) {
    var images = sending ? [] : U.imagesOf(files);
    if (!images.length) { return; }
    sending = true;
    var text = U.plural(images.length, 'Bild wird', 'Bilder werden') + ' hochgeladen …';
    cover.classList.add('is-sending');
    meter.hidden = false;
    fill.style.setProperty('--mat-meter', '0%');
    show(text, '0 %');
    U.upload(images, { spaceId: Number(root.getAttribute('data-space-id')) }, function (p) {
      var percent = Math.round(p * 100) + ' %';
      line.textContent = percent;
      fill.style.setProperty('--mat-meter', percent.replace(' ', ''));
    }).then(function (result) {
      var done = result.uploaded.length;
      // with something uploaded the messages wait for the list that is loaded next; else the page stays as it is
      var say = done ? U.toastLater : U.toast;
      if (done) { say(U.plural(done, 'Bild', 'Bilder') + ' hochgeladen.', 'success'); }
      result.errors.slice(0, 3).forEach(function (e) { say((e.fileName ? '„' + e.fileName + '“: ' : '') + e.error, 'danger'); });
      if (result.errors.length > 3) { say('Und ' + U.plural(result.errors.length - 3, 'weitere Datei', 'weitere Dateien') + '.', 'danger'); }
      if (done) { window.location.assign(root.getAttribute('data-after') || '/Assets'); return; }
      sending = false;
      cover.hidden = true;
      cover.classList.remove('is-sending');
      meter.hidden = true;
    });
  }

  U.onFileDrop({
    start: function () { if (!sending) { show('Zum Hochladen loslassen', 'in „' + root.getAttribute('data-space-name') + '“'); } },
    end: function () { if (!sending) { cover.hidden = true; } },
    drop: send,
  });

  root.addEventListener('click', function (ev) {
    var link = ev.target instanceof Element ? ev.target.closest('a[href="/Assets/Upload"]') : null;
    if (!link || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) { return; }
    ev.preventDefault();
    var input = U.el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.png,.jpg,.jpeg,.gif,.webp,.svg', multiple: true, class: 'mat-sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-asset-file': '' });
    root.appendChild(input);
    input.addEventListener('change', function () { var files = Array.prototype.slice.call(input.files); input.remove(); send(files); });
    input.addEventListener('cancel', function () { input.remove(); });
    input.click();
  });
})();
