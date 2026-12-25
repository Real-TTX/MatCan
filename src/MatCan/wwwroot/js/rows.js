/* MatCan: the rows of the start page that are wider than the page (formats, what was used last, templates). A finger swipes them; for a mouse this script adds a round button at each end that turns
   the row by almost a page, visible only while there is something to turn to. <div class="dt-row" data-dt-row> holds ONE scroller: a list of tiles, or the file browser, which builds its grid itself
   and later (so the scroller is looked up again whenever the row changes). Without script the row still scrolls. */
(function () {
  'use strict';

  var SCROLLER = '.dt-formats, .dt-tilerow, .dt-bgrid';
  // sub-pixel sizes: a row that is scrolled to its end may stop half a pixel before it
  var SLACK = 4;

  function button(side, label) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'dt-row__btn dt-row__btn--' + side;
    b.setAttribute('aria-label', label);
    b.hidden = true;
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'mat-icon');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', side === 'prev' ? '#mat-i-chevron-left' : '#mat-i-chevron-right');
    svg.appendChild(use);
    b.appendChild(svg);
    return b;
  }

  function setup(row) {
    var prev = button('prev', 'Zurückblättern');
    var next = button('next', 'Weiterblättern');
    var seen = null;

    function scroller() {
      var el = row.querySelector(SCROLLER);
      if (el && el !== seen) {
        seen = el;
        el.addEventListener('scroll', refresh, { passive: true });
        if (size) { size.observe(el); }
      }
      return el;
    }

    function refresh() {
      var el = scroller();
      var room = el ? el.scrollWidth - el.clientWidth : 0;
      prev.hidden = !el || el.scrollLeft <= SLACK;
      next.hidden = !el || el.scrollLeft >= room - SLACK;
    }

    function turn(direction) {
      var el = scroller();
      if (!el) { return; }
      var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollBy({ left: direction * el.clientWidth * 0.85, behavior: calm ? 'auto' : 'smooth' });
    }

    var size = 'ResizeObserver' in window ? new ResizeObserver(refresh) : null;
    prev.addEventListener('click', function () { turn(-1); });
    next.addEventListener('click', function () { turn(1); });
    row.appendChild(prev);
    row.appendChild(next);
    new MutationObserver(function (changes) {
      if (changes.some(function (c) { return c.target !== prev && c.target !== next; })) { refresh(); }
    }).observe(row, { childList: true, subtree: true });
    refresh();
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-dt-row]'), setup);
})();
