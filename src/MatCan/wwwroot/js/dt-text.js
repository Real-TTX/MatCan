/* MatCan editor: the texts. say('Seite {0}', n) is the text in the language of the window; the German text itself is the key, so the scripts read as before.
   In a browser the editor speaks German. The window of a program (docs/HOST.md) names its language and has some words of its own: there nothing is uploaded or downloaded.
   dt-text.en.js and dt-text.program.js bring those, and only such a window loads them. tools/texts.js finds a text without its translation. */
(function (global) {
  'use strict';

  var host = global.DtHost || null;
  var lang = host && host.language ? String(host.language) : 'de';
  var texts = new Map();

  function fill(text, values) {
    return values.length ? text.replace(/\{(\d+)\}/g, function (all, i) { return Number(i) < values.length ? String(values[i]) : all; }) : text;
  }

  function lookUp(key) { return texts.has(key) ? texts.get(key) : null; }

  /** The text for a German one, {0} {1} … filled in. One that is not known stays as it is: a name of the person, a message of a newer server. */
  function say(text) {
    var known = lookUp(text);
    return fill(known === null ? String(text === null || text === undefined ? '' : text) : known, Array.prototype.slice.call(arguments, 1));
  }

  /** The same German word with another meaning: say.of('history', 'Verlauf') is no gradient. */
  say.of = function (meaning, text) {
    var known = lookUp(meaning + ':' + text);
    return known === null ? say(text) : known;
  };

  var locale = (host && host.locale) || (lang === 'de' ? 'de-DE' : lang);
  var point = ',';
  try { point = (1.5).toLocaleString(locale).charAt(1); } catch (e) { locale = 'de-DE'; }

  global.say = say;
  global.DtText = {
    lang: lang,
    /** For dates and numbers in the surface; what a design prints keeps the language of the design. */
    locale: locale,
    /** The decimal point. */
    point: point,
    /** Nothing goes into a cloud in a program: a picture of pictures there, and a plus where some are added. */
    icon: function (name) { return (host && { 'cloud-upload': 'images', upload: 'plus' }[name]) || name; },
    add: function (language, table) { if (host && language === lang) { Object.keys(table).forEach(function (key) { texts.set(key, table[key]); }); } },
    /** What the server has written into the page: its words, titles and names for screen readers. The scripts come afterwards and speak for themselves. */
    page: function () {
      if (!host) { return; }
      var root = global.document.documentElement;
      root.lang = lang;
      var marks = function (el, names) { names.forEach(function (name) { var known = el.hasAttribute(name) ? lookUp(el.getAttribute(name)) : null; if (known !== null) { el.setAttribute(name, known); } }); };
      marks(root, ['data-dlg-ok', 'data-dlg-cancel', 'data-dlg-close', 'data-dlg-confirm', 'data-dlg-notice', 'data-dlg-input', 'data-msg-required', 'data-msg-type', 'data-msg-pattern', 'data-copied']);
      root.querySelectorAll('.dt-ds use').forEach(function (use) { var name = /^#dt-i-(.+)$/.exec(use.getAttribute('href')); if (name) { use.setAttribute('href', '#dt-i-' + global.DtText.icon(name[1])); } });
      root.querySelectorAll('.dt-ds, .dt-ds *, .dt-run, .dt-run *').forEach(function (el) {
        marks(el, ['title', 'aria-label', 'placeholder']);
        el.childNodes.forEach(function (node) {
          var words = node.nodeType === 3 ? node.data.trim() : '';
          var known = words ? lookUp(words) : null;
          if (known !== null) { node.data = node.data.replace(words, function () { return known; }); }
        });
      });
    },
  };
})(window);
