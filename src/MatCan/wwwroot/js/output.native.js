/* MatCan: the bar above the sheets of a print in the window of a program (docs/HOST.md, "The view of a print"). The program draws it with its messages; output.js fills the one of the page as in a browser,
   and this file reads it from there. In a browser there is no DtHost and nothing happens here. */
(function () {
  'use strict';

  var host = window.DtHost;
  var root = document.getElementById('dt-run');
  if (!root || !host || (host.native || []).indexOf('print') < 0) { return; }

  var BUTTONS = ['print', 'pdf', 'download'];
  var done = 0;            // the last order that was carried out

  function part(name) { return document.getElementById('dt-run-' + name); }
  function words(el) { return el.textContent.replace(/\s+/g, ' ').trim(); }

  function describe() {
    var state = root.getAttribute('data-state');
    var meter = parseFloat(part('meter').style.getPropertyValue('--mat-meter'));
    return {
      n: done, state: state, title: words(part('title')), meta: words(part('meta')), status: words(part('status')),
      // also what is made when the sheets are there already: the PDF
      progress: state === 'error' || (state === 'ready' && !(meter < 100)) ? null : (meter || 0) / 100,
      warnings: part('warnings').hidden ? null : { title: words(part('warnings-title')), lines: Array.prototype.map.call(part('warnings-list').children, words) },
      error: part('error').hidden ? null : words(part('error-text')),
      buttons: BUTTONS.map(function (key) { return [key, part(key)]; }).filter(function (b) { return !b[1].hidden; }).map(function (b) {
        return { key: b[0], text: words(b[1]), icon: b[0] === 'print' ? 'printer' : 'download', main: b[1].classList.contains('mat-btn--primary'), off: !!b[1].disabled };
      }),
    };
  }

  var isAsked = false;
  function tell() {
    if (isAsked) { return; }
    isAsked = true;
    Promise.resolve().then(function () { isAsked = false; host.send('print', describe()); });
  }

  host.on('print', function (data) {
    var o = JSON.parse(data);
    // whatever happens the window hears that its order was dealt with
    try {
      var button = o.do === 'press' && BUTTONS.indexOf(o.key) >= 0 ? part(o.key) : null;
      if (button && !button.hidden && !button.disabled) { button.click(); }
    } finally { done = o.n; tell(); }
  });

  root.classList.add('is-bar-away');     // output.css
  var watch = new MutationObserver(tell);
  watch.observe(root, { attributes: true });
  [root.querySelector('.dt-run__bar'), part('warnings'), part('error')].forEach(function (el) { watch.observe(el, { attributes: true, childList: true, characterData: true, subtree: true }); });
  tell();
})();
