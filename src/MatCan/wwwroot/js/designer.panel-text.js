/* MatCan editor, part 8c: the panel "Text". Three buttons add a heading, a subheading or body text (with the fonts of the brand when /Brand has them) and the Schriftkombinationen
   below are ready text groups (Anna & Paul, SALE, Danke! ...) by occasion, drawn by the engine as previews. A combination is inserted as ONE group in the middle of the page (or where it is
   dropped), sized to about 70 % of the page width; it only uses fonts that ship with the app. The combinations are written in a reference frame of 100 mm width (font sizes in pt at that
   width) and scaled with D.scaleNodes to the page, so they look the same on a label and on a poster. They are drawn for light paper: on a dark ground (app.inkFor) everything that does not lie on a
   plate of its own gets a light version of its colour (forDarkGround). LOOK at all of them after a change: tests/e2e/combos-sheet.js draws them on white and on dark pages. */
(function () {
  'use strict';

  var D = window.DtDesigner;
  var REF_W = 100;

  /** A text of a combination: box and font in the reference frame. o: font, size (pt), weight, color, y, h (mm, else from size and lines), lines, align, italic, upper, ls (em), lh, x, w, extra. */
  function T(text, o) {
    var lines = o.lines || 1;
    var lh = o.lh || 1.15;
    var h = o.h || (o.size * 25.4 / 72 * lh * lines + 0.8);
    return Object.assign({
      type: 'text', text: text, x: o.x === undefined ? 0 : o.x, y: o.y, w: o.w === undefined ? REF_W : o.w, h: h, fontFamily: o.font, fontSize: o.size, fontWeight: o.weight || 400, italic: !!o.italic,
      color: o.color || '#111827', align: o.align || 'center', valign: o.valign || 'middle', lineHeight: lh, letterSpacing: o.ls || 0, uppercase: !!o.upper, wrap: o.wrap !== false,
    }, o.extra || {});
  }

  function R(o) {
    return Object.assign({ type: 'shape', shape: 'rect', fill: o.fill === undefined ? null : o.fill, stroke: o.stroke || null, strokeWidth: o.sw || 1, radius: o.radius || 0, x: o.x, y: o.y, w: o.w, h: o.h }, o.extra || {});
  }

  /** A shape of a combination by kind (ellipse, star, heart ...). */
  function S(shape, o) { return R(Object.assign({}, o, { extra: Object.assign({ shape: shape }, o.extra || {}) })); }

  /** A thin horizontal line. */
  function L(x, y, w, fill, h) { return R({ x: x, y: y, w: w, h: h || 0.5, fill: fill }); }

  var OCCASIONS = [['geburtstag', say('Geburtstag')], ['hochzeit', say('Hochzeit')], ['feste', say('Feste')], ['kinder', say('Kinder')], ['social', say('Social Media')], ['laden', say('Laden')], ['business', say('Business')]];

  var COMBOS = [
    // ---- Geburtstag
    { id: 'geburtstag-zahl', name: say('Endlich 30'), group: 'geburtstag', h: 74, items: [
      T('30', { font: 'Abril Fatface', size: 158, color: '#f08a4b', y: 14, h: 50 }),
      T(say('Endlich'), { font: 'Dancing Script', size: 56, weight: 700, color: '#1d3557', x: 0, w: 66, y: 0, h: 22, extra: { rotation: -6 } }),
      T(say('JAHRE JUNG'), { font: 'Josefin Sans', size: 17, weight: 600, color: '#1d3557', ls: 0.34, y: 65, h: 8 }),
    ] },
    { id: 'geburtstag-glueck', name: say('Alles Gute zum Geburtstag'), group: 'geburtstag', h: 48, items: [
      T(say('Alles Gute'), { font: 'Pacifico', size: 58, color: '#7c3aed', y: 0, h: 29 }),
      R({ x: 12, y: 31, w: 76, h: 13, fill: '#ffd23f', extra: { rotation: -2.5 } }),
      T(say('ZUM GEBURTSTAG'), { font: 'Fredoka', size: 20, weight: 600, color: '#2e1065', ls: 0.1, x: 12, w: 76, y: 31.5, h: 12, extra: { rotation: -2.5 } }),
    ] },
    { id: 'geburtstag-bogen', name: say('Hoch sollst du leben'), group: 'geburtstag', h: 52, items: [
      T(say('HOCH SOLLST DU LEBEN'), { font: 'Baloo 2', size: 21, weight: 700, color: '#0f766e', ls: 0.08, y: 0, h: 22, valign: 'top', extra: { curve: 22 } }),
      T(say('Hurra!'), { font: 'Pacifico', size: 64, color: '#e4572e', y: 16, h: 32 }),
      S('star', { x: 1, y: 28, w: 10, h: 10, fill: '#f4b400' }), S('star', { x: 89, y: 28, w: 10, h: 10, fill: '#f4b400' }),
    ] },
    { id: 'danke', name: say('Danke!'), group: 'geburtstag', h: 50, items: [
      T(say('Danke!'), { font: 'Caveat', size: 102, weight: 700, color: '#e5484d', y: 0, h: 38 }),
      T(say('VON HERZEN'), { font: 'Montserrat', size: 13, weight: 600, color: '#6b7280', ls: 0.32, y: 40, h: 7 }),
    ] },
    // ---- Hochzeit
    { id: 'hochzeit-namen', name: 'Anna & Paul', group: 'hochzeit', h: 49, items: [
      T(say('WIR HEIRATEN'), { font: 'Cinzel', size: 14, weight: 500, color: '#57534e', ls: 0.36, y: 0, h: 7 }),
      T('Anna & Paul', { font: 'Great Vibes', size: 57, color: '#a87b3d', y: 9, h: 29, wrap: false }),
      L(8, 43.2, 22, '#c9a86a'), L(70, 43.2, 22, '#c9a86a'),
      T('12. Juni 2027', { font: 'Cormorant Garamond', size: 20, weight: 600, italic: true, color: '#57534e', x: 30, w: 40, y: 38.5, h: 10 }),
    ] },
    { id: 'hochzeit-datum', name: 'Save the Date', group: 'hochzeit', h: 56, items: [
      T('SAVE', { font: 'Cinzel', size: 60, weight: 500, color: '#3f3a36', ls: 0.12, y: 0, h: 25 }),
      T('DATE', { font: 'Cinzel', size: 60, weight: 500, color: '#3f3a36', ls: 0.12, y: 30, h: 25 }),
      T('the', { font: 'Allura', size: 58, color: '#c08497', y: 15, h: 26 }),
    ] },
    { id: 'hochzeit-monogramm', name: say('Monogramm'), group: 'hochzeit', h: 78, items: [
      S('ellipse', { x: 19, y: 0, w: 62, h: 62, stroke: '#b08d57', sw: 1.2 }), S('ellipse', { x: 21.5, y: 2.5, w: 57, h: 57, stroke: '#b08d57', sw: 0.5 }),
      T('L', { font: 'Cormorant Garamond', size: 88, weight: 500, color: '#3f3a36', x: 24, w: 26, y: 13, h: 36 }),
      T('M', { font: 'Cormorant Garamond', size: 88, weight: 500, color: '#3f3a36', x: 47, w: 32, y: 13, h: 36 }),
      T('&', { font: 'Great Vibes', size: 40, color: '#b08d57', x: 38, w: 18, y: 34, h: 18 }),
      T(say('LENA UND MAX'), { font: 'Josefin Sans', size: 15, weight: 400, color: '#57534e', ls: 0.34, y: 69, h: 8 }),
    ] },
    { id: 'hochzeit-danke', name: say('Danke für diesen Tag'), group: 'hochzeit', h: 46, items: [
      T(say('Danke'), { font: 'Parisienne', size: 82, color: '#7d8f69', y: 0, h: 34 }),
      T(say('FÜR DIESEN TAG'), { font: 'Raleway', size: 14, weight: 500, color: '#44403c', ls: 0.3, x: 14, w: 72, y: 37, h: 7 }),
      S('heart', { x: 4, y: 38.2, w: 5, h: 4.6, fill: '#c08497' }), S('heart', { x: 91, y: 38.2, w: 5, h: 4.6, fill: '#c08497' }),
    ] },
    // ---- Feste
    { id: 'feste-sommer', name: say('Sommerfest'), group: 'feste', h: 56, items: [
      S('ellipse', { x: 32, y: 0, w: 36, h: 36, fill: '#ffc93c' }),
      T(say('Sommer'), { font: 'Pacifico', size: 66, color: '#e4572e', y: 11, h: 30 }),
      T(say('FEST'), { font: 'Righteous', size: 34, color: '#0b7a75', ls: 0.5, x: 6, w: 94, y: 41, h: 14 }),
    ] },
    { id: 'feste-weihnachten', name: say('Frohe Weihnachten'), group: 'feste', h: 50, items: [
      T(say('Frohe'), { font: 'Great Vibes', size: 74, color: '#b3262e', y: 0, h: 30 }),
      T(say('WEIHNACHTEN'), { font: 'Cinzel', size: 32, weight: 600, color: '#1f4d3a', ls: 0.06, y: 28, h: 13 }),
      L(18, 46.4, 28, '#c9a04e'), L(54, 46.4, 28, '#c9a04e'), S('star', { x: 47.5, y: 44.2, w: 5, h: 5, fill: '#c9a04e' }),
    ] },
    { id: 'feste-silvester', name: say('Guten Rutsch'), group: 'feste', h: 54, items: [
      R({ x: 0, y: 0, w: 100, h: 54, fill: '#14213d', radius: 3 }),
      T('2028', { font: 'Abril Fatface', size: 84, color: '#d9b566', ls: 0.02, y: 3, h: 31 }),
      T(say('Guten Rutsch'), { font: 'Allura', size: 48, color: '#ffffff', y: 31, h: 20 }),
      S('star', { x: 5, y: 6, w: 5.5, h: 5.5, fill: '#d9b566' }), S('star', { x: 90, y: 12, w: 4, h: 4, fill: '#ffffff' }), S('star', { x: 5, y: 40, w: 4, h: 4, fill: '#ffffff' }), S('star', { x: 92, y: 45, w: 4.5, h: 4.5, fill: '#d9b566' }),
    ] },
    { id: 'feste-party', name: say('Party ab 20 Uhr'), group: 'feste', h: 54, items: [
      T('PARTY', { font: 'Anton', size: 108, color: '#22d3ee', ls: 0.02, x: 3.2, w: 96.8, y: 1.4, h: 39 }),
      T('PARTY', { font: 'Anton', size: 108, color: '#db2777', ls: 0.02, y: 0, h: 39 }),
      R({ x: 12, y: 42, w: 76, h: 11, fill: '#111827' }),
      T(say('SAMSTAG AB 20 UHR'), { font: 'Montserrat', size: 15, weight: 700, color: '#ffffff', ls: 0.12, x: 12, w: 76, y: 42, h: 11 }),
    ] },
    { id: 'einladung', name: say('Einladung'), group: 'feste', h: 62, items: [
      T('DU BIST EINGELADEN', { font: 'Montserrat', size: 11, weight: 600, color: '#6b7280', ls: 0.3, y: 0, h: 6 }),
      T(say('Hoffest'), { font: 'Playfair Display', size: 68, weight: 700, color: '#78350f', y: 8, h: 30 }),
      R({ x: 40, y: 40, w: 20, h: 0.7, fill: '#a16207' }),
      T(say('Samstag · 14 Uhr'), { font: 'Open Sans', size: 18, weight: 500, color: '#374151', y: 44, h: 10 }),
    ] },
    // ---- Kinder
    { id: 'kinder-party', name: say('Kinder-Party'), group: 'kinder', h: 50, items: [
      T(say('Kinder'), { font: 'Fredoka', size: 64, weight: 600, color: '#26547c', y: 0, h: 26 }),
    ].concat(['P', 'A', 'R', 'T', 'Y'].map(function (c, i) {
      return S('ellipse', { x: 6 + i * 18, y: 28 + (i % 2 ? 3 : 0), w: 16.5, h: 16.5, fill: ['#ef476f', '#f78c1f', '#06a77d', '#1c8ac0', '#8a4fd3'][i] });
    }), ['P', 'A', 'R', 'T', 'Y'].map(function (c, i) {
      return T(c, { font: 'Fredoka', size: 32, weight: 600, color: '#ffffff', x: 6 + i * 18, w: 16.5, y: 28 + (i % 2 ? 3 : 0), h: 16.5 });
    })) },
    { id: 'kinder-alter', name: say('Mia wird 6'), group: 'kinder', h: 60, items: [
      S('star', { x: 45, y: 0, w: 55, h: 55, fill: '#ffd23f', extra: { points: 8, innerRadius: 0.72 } }),
      T('6', { font: 'Baloo 2', size: 108, weight: 800, color: '#e4572e', x: 45, w: 55, y: 2, h: 53 }),
      T(say('Mia'), { font: 'Pacifico', size: 60, color: '#1c8ac0', align: 'left', x: 1, w: 48, y: 6, h: 28 }),
      T('wird', { font: 'Patrick Hand', size: 38, color: '#374151', align: 'left', x: 10, w: 34, y: 34, h: 16 }),
    ] },
    { id: 'kinder-schatz', name: say('Schatzsuche'), group: 'kinder', h: 52, items: [
      T(say('Schatzsuche'), { font: 'Amatic SC', size: 86, weight: 700, color: '#6b3f1d', y: 0, h: 32 }),
      { type: 'shape', shape: 'line', x: 8, y: 35, w: 70, h: 0, stroke: '#c0392b', strokeWidth: 2.4, dash: 'dashed' },
      T('X', { font: 'Permanent Marker', size: 30, color: '#c0392b', x: 80, w: 14, y: 28.5, h: 13 }),
      T(say('Wer kommt mit?'), { font: 'Gochi Hand', size: 26, color: '#374151', y: 40, h: 12 }),
    ] },
    // ---- Social Media
    { id: 'social-zitat', name: say('Zitat'), group: 'social', h: 74, items: [
      T('”', { font: 'Abril Fatface', size: 130, color: '#e07a5f', align: 'left', x: 1, w: 34, y: -2, h: 46, lh: 1, valign: 'top' }),
      T(say('Einfach\nmachen.'), { font: 'Playfair Display', size: 58, weight: 500, italic: true, color: '#22223b', align: 'left', x: 3, w: 97, y: 18, lines: 2, lh: 1.05 }),
      L(3, 69.2, 14, '#e07a5f', 0.9),
      T(say('DEIN NAME'), { font: 'Montserrat', size: 13, weight: 600, color: '#6b7280', ls: 0.24, align: 'left', x: 21, w: 60, y: 66, h: 7 }),
    ] },
    { id: 'social-tipps', name: say('3 Tipps'), group: 'social', h: 46, items: [
      T('3', { font: 'Abril Fatface', size: 158, color: '#2a9d8f', x: 0, w: 33, y: 0, h: 46 }),
      T(say('Tipps für'), { font: 'Caveat', size: 46, weight: 700, color: '#374151', align: 'left', x: 36, w: 64, y: 3, h: 18 }),
      T(say('ORDNUNG'), { font: 'Poppins', size: 30, weight: 700, color: '#111827', align: 'left', x: 36, w: 64, y: 21.5, h: 13, wrap: false }),
      L(36.6, 37, 22, '#2a9d8f', 1.4),
    ] },
    { id: 'social-live', name: say('Heute live'), group: 'social', h: 44, items: [
      R({ x: 30, y: 0, w: 40, h: 14, fill: '#e11d48', radius: 7 }), S('ellipse', { x: 36, y: 5, w: 4, h: 4, fill: '#ffffff' }),
      T('LIVE', { font: 'Poppins', size: 22, weight: 700, color: '#ffffff', ls: 0.12, x: 42, w: 24, y: 0, h: 14 }),
      T(say('Heute, 19 Uhr'), { font: 'Poppins', size: 38, weight: 700, color: '#111827', y: 16, h: 17 }),
      T(say('Schalte ein und stell deine Fragen'), { font: 'Poppins', size: 14, color: '#6b7280', y: 35, h: 8 }),
    ] },
    { id: 'social-gewinn', name: say('Gewinnspiel'), group: 'social', h: 50, items: [
      T(say('Jetzt mitmachen'), { font: 'Kaushan Script', size: 30, color: '#6d28d9', y: 0, h: 14 }),
      R({ x: 2, y: 16, w: 96, h: 25, fill: '#fde047', extra: { rotation: -1.5 } }),
      T(say('GEWINNSPIEL'), { font: 'Anton', size: 47, color: '#1e1b4b', ls: 0.03, x: 2, w: 96, y: 16, h: 25, extra: { rotation: -1.5 } }),
      T(say('bis Sonntag'), { font: 'Poppins', size: 15, weight: 600, color: '#374151', y: 43, h: 7 }),
    ] },
    // ---- Laden
    { id: 'laden-eroeffnung', name: say('Neueröffnung'), group: 'laden', h: 52, items: [
      T(say('WIR FREUEN UNS AUF DICH'), { font: 'Josefin Sans', size: 13, weight: 600, color: '#57534e', ls: 0.2, y: 0, h: 7 }),
      T(say('Neueröffnung'), { font: 'Playfair Display', size: 43, weight: 800, color: '#9a3412', y: 9, h: 21, wrap: false }),
      R({ x: 20, y: 34, w: 60, h: 16, fill: '#166534', radius: 8 }),
      T(say('Samstag, 1. Mai'), { font: 'Dancing Script', size: 25, weight: 700, color: '#ffffff', x: 20, w: 60, y: 34, h: 16 }),
    ] },
    { id: 'laden-rabatt', name: say('Rabatt-Siegel'), group: 'laden', h: 84, items: [
      S('star', { x: 8, y: 0, w: 84, h: 84, fill: '#dc2626', extra: { points: 12, innerRadius: 0.9 } }), S('ellipse', { x: 16, y: 8, w: 68, h: 68, stroke: '#ffffff', sw: 1.2 }),
      T(say('NUR HEUTE'), { font: 'Oswald', size: 21, weight: 600, color: '#fde68a', ls: 0.14, x: 16, w: 68, y: 13, h: 22, valign: 'top', extra: { curve: 28 } }),
      T('−50 %', { font: 'Anton', size: 62, color: '#ffffff', x: 16, w: 68, y: 29, h: 27 }),
      T(say('auf alles'), { font: 'Kaushan Script', size: 25, color: '#ffffff', x: 16, w: 68, y: 56, h: 12 }),
    ] },
    { id: 'laden-cafe', name: say('Kaffee & Kuchen'), group: 'laden', h: 58, items: [
      T(say('Kaffee'), { font: 'Pacifico', size: 72, color: '#6f4518', y: 0, h: 33 }),
      T('& KUCHEN', { font: 'Oswald', size: 32, weight: 600, color: '#b5651d', ls: 0.22, x: 4, w: 96, y: 37, h: 14 }),
      L(8, 55.8, 24, '#6f4518'), L(68, 55.8, 24, '#6f4518'),
      T(say('SEIT 1987'), { font: 'Josefin Sans', size: 12, weight: 600, color: '#6f4518', ls: 0.2, x: 32, w: 36, y: 53, h: 6 }),
    ] },
    { id: 'laden-offen', name: say('Wir haben geöffnet'), group: 'laden', h: 54, items: [
      R({ x: 1, y: 9, w: 98, h: 44, stroke: '#0f766e', sw: 2.2, radius: 2 }),
      T(say('Wir haben'), { font: 'Dancing Script', size: 40, weight: 700, color: '#0f766e', y: 11, h: 17 }),
      T(say('GEÖFFNET'), { font: 'Oswald', size: 50, weight: 700, color: '#134e4a', ls: 0.06, x: 3, w: 94, y: 27, h: 22 }),
    ] },
    { id: 'sale', name: 'SALE −30 %', group: 'laden', h: 54, items: [
      T('SALE', { font: 'Bebas Neue', size: 104, color: '#e5484d', y: 0, h: 38, ls: 0.02 }),
      T('−30 %', { font: 'Montserrat', size: 46, weight: 800, color: '#111827', y: 37, h: 17 }),
    ] },
    { id: 'markt', name: say('Frisch vom Markt'), group: 'laden', h: 44, items: [
      T(say('Frisch vom Markt'), { font: 'Kaushan Script', size: 33, color: '#2e7d4f', y: 0, h: 22 }),
      T(say('OBST · GEMÜSE · BLUMEN'), { font: 'Montserrat', size: 11, weight: 600, color: '#374151', ls: 0.22, y: 25, h: 7 }),
      R({ x: 38, y: 36, w: 24, h: 0.7, fill: '#2e7d4f' }),
    ] },
    { id: 'angebot', name: say('Angebot der Woche'), group: 'laden', h: 48, items: [
      T(say('ANGEBOT'), { font: 'Oswald', size: 60, weight: 700, color: '#14532d', y: 0, h: 26, ls: 0.04 }),
      R({ x: 34, y: 28, w: 32, h: 0.9, fill: '#14532d' }),
      T(say('der Woche'), { font: 'Playfair Display', size: 30, italic: true, weight: 500, color: '#14532d', y: 31, h: 14 }),
    ] },
    { id: 'neu', name: say('Neu eingetroffen'), group: 'laden', h: 50, items: [
      T(say('Neu'), { font: 'Pacifico', size: 72, color: '#db2777', y: 0, h: 32 }),
      T('eingetroffen', { font: 'Montserrat', size: 25, weight: 700, color: '#111827', y: 33, h: 13 }),
    ] },
    { id: 'hausgemacht', name: say('Hausgemacht'), group: 'laden', h: 40, items: [
      R({ x: 4, y: 0, w: 92, h: 40, fill: '#fff7ed', stroke: '#a16207', sw: 1.4, radius: 8 }),
      T(say('HAUSGEMACHT'), { font: 'Montserrat', size: 21, weight: 800, color: '#78350f', ls: 0.12, y: 6, h: 11 }),
      T(say('mit Liebe gemacht'), { font: 'Kaushan Script', size: 27, color: '#a16207', y: 18, h: 14 }),
    ] },
    { id: 'regional', name: say('Regional & frisch'), group: 'laden', h: 46, items: [
      T(say('Regional'), { font: 'Playfair Display', size: 54, weight: 800, color: '#1e3a8a', y: 0, h: 24 }),
      T('& frisch', { font: 'Playfair Display', size: 42, italic: true, weight: 500, color: '#2f86f6', y: 23, h: 19 }),
    ] },
    { id: 'zeiten', name: say('Öffnungszeiten'), group: 'laden', h: 48, items: [
      T(say('Öffnungszeiten'), { font: 'Oswald', size: 38, weight: 600, color: '#111827', y: 0, h: 17, ls: 0.02 }),
      R({ x: 40, y: 19, w: 20, h: 0.7, fill: '#1fb3d6' }),
      T(say('Mo–Fr  8–18 Uhr\nSa  8–13 Uhr'), { font: 'Montserrat', size: 16, weight: 500, color: '#374151', y: 23, lines: 2, lh: 1.5 }),
    ] },
    { id: 'tages', name: say('Tagesangebot'), group: 'laden', h: 56, items: [
      R({ x: 0, y: 0, w: 100, h: 56, fill: '#111827', radius: 7 }),
      T(say('Tagesangebot'), { font: 'Permanent Marker', size: 32, color: '#facc15', y: 7, h: 20 }),
      T(say('NUR HEUTE'), { font: 'Bebas Neue', size: 40, color: '#ffffff', ls: 0.14, y: 30, h: 15 }),
    ] },
    // ---- Business
    { id: 'business-name', name: say('Name und Beruf'), group: 'business', h: 40, items: [
      R({ x: 0, y: 0, w: 1.6, h: 40, fill: '#2563eb' }),
      T('JULIA', { font: 'Montserrat', size: 32, weight: 300, color: '#111827', ls: 0.14, align: 'left', x: 7, w: 93, y: 0, h: 13 }),
      T('BERGMANN', { font: 'Montserrat', size: 37, weight: 800, color: '#111827', ls: 0.03, align: 'left', x: 7, w: 93, y: 12, h: 15 }),
      T(say('Architektin'), { font: 'Lora', size: 21, italic: true, color: '#2563eb', align: 'left', x: 7, w: 93, y: 29, h: 11 }),
    ] },
    { id: 'business-stelle', name: say('Wir suchen dich'), group: 'business', h: 54, items: [
      T(say('Wir suchen'), { font: 'Poppins', size: 32, weight: 500, color: '#374151', align: 'left', x: 2, w: 98, y: 0, h: 15 }),
      T('dich.', { font: 'Poppins', size: 84, weight: 700, color: '#111827', align: 'left', x: 1, w: 99, y: 8, h: 34 }),
      R({ x: 3, y: 39.5, w: 63, h: 3, fill: '#f59e0b' }),
      T(say('Vollzeit oder Teilzeit · ab sofort'), { font: 'Poppins', size: 14, color: '#6b7280', align: 'left', x: 2, w: 98, y: 46, h: 8 }),
    ] },
    { id: 'business-zahl', name: say('Kennzahl'), group: 'business', h: 50, items: [
      T('98 %', { font: 'Inter', size: 96, weight: 800, color: '#0f766e', ls: -0.03, y: 0, h: 35 }),
      L(42, 36.4, 16, '#94a3b8', 0.6),
      T(say('zufriedene Kunden'), { font: 'Lora', size: 26, italic: true, color: '#1f2937', y: 39, h: 11 }),
    ] },
  ];

  /** The light version of a colour for a dark ground: a grey becomes white (a pale grey when it was a quiet one), a colour keeps its hue and gets lighter until it reads on navy or dark green. */
  function lightVersion(hex) {
    var rgb = [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16) / 255; });
    var lum = function (c) { var l = c.map(function (v) { return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
    var max = Math.max.apply(null, rgb);
    var min = Math.min.apply(null, rgb);
    if (lum(rgb) >= 0.45) { return hex; }
    if (max - min < 0.11) { return lum(rgb) < 0.08 ? '#ffffff' : '#d9dee6'; }
    for (var part = 0.05; part < 1; part += 0.05) {
      // towards white, the pure hue first: a dark brown becomes a warm sand, not a grey
      var lifted = rgb.map(function (v) { var pure = v / max; return Math.min(1, v + (pure - v) * Math.min(1, part * 1.6)) * (1 - part * 0.75) + part * 0.75; });
      if (lum(lifted) >= 0.45) { return '#' + lifted.map(function (v) { return Math.round(v * 255).toString(16).padStart(2, '0'); }).join(''); }
    }
    return '#ffffff';
  }

  /** The items of a combination on a dark ground: what lies on a plate of the combination (a filled shape in front of which it stands) stays as it is, everything else gets its light version. */
  function forDarkGround(items) {
    var plates = [];
    return items.map(function (it) {
      var cx = it.x + it.w / 2;
      var cy = it.y + it.h / 2;
      var onPlate = plates.some(function (p) { return cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h && it.h <= p.h * 1.6; });
      if (it.type === 'shape' && it.fill && it.w > 12 && it.h > 6) { plates.push(it); return it; }
      if (onPlate) { return it; }
      var out = Object.assign({}, it);
      ['color', 'fill', 'stroke'].forEach(function (k) { if (typeof out[k] === 'string') { out[k] = lightVersion(out[k]); } });
      return out;
    });
  }

  /** The nodes of a combination as one group in document units, 0/0 at the top left, width `targetWidth` (document units); dark: for a dark ground. */
  function comboGroup(app, combo, targetWidth, dark) {
    var unit = app.doc.unit;
    var u = unit === 'px' ? 96 / 25.4 : 1;
    var G = targetWidth / REF_W;
    var s = G / u;
    var items = D.clone(combo.items);
    var ref = window.DtEngine.normalize({ unit: 'mm', width: REF_W, height: combo.h, pages: [{ elements: dark ? forDarkGround(items) : items }] });
    var nodes = ref.pages[0].elements;
    D.scaleNodes(nodes, G, s);
    var group = D.withDefaults({ id: 'g', type: 'group', children: nodes }, unit);
    D.fixGroups([group]);
    return group;
  }

  /** Inserts a combination: centred on the page or on `at` (document point). */
  function insertCombo(app, combo, at) {
    if (!app.editable()) { return null; }
    var doc = app.doc;
    var width = Math.min(doc.width * 0.7, doc.height * 0.7 * REF_W / combo.h);
    var cx = at ? at.x : doc.width / 2;
    var cy = at ? at.y : doc.height / 2;
    var height = width * combo.h / REF_W;
    // the ground where it will stand decides, as for every new text (app.inkFor): white ink there means a dark ground
    var dark = app.inkFor({ x: cx - width / 2, y: cy - height / 2, w: width, h: height }) === '#ffffff';
    var g = comboGroup(app, combo, width, dark);
    var nextId = D.idMaker(doc);
    var made = D.cloneNodes([g], nextId, cx - (g.x + g.w / 2), cy - (g.y + g.h / 2));
    made[0].name = combo.name;
    return app.addNodes(made, [], 'add') ? made[0].id : null;
  }
  D.textCombos = { list: COMBOS, occasions: OCCASIONS, insert: insertCombo, build: comboGroup };

  var occasion = '';   // the chip that was chosen last: the panel is built again on many occasions

  /** A combination as a document of its own, with a little air around it. */
  function comboSample(combo) {
    var elements = D.clone(combo.items);
    var pad = 3;
    elements.forEach(function (e) { e.x += pad; e.y += pad; });
    return { schema: 2, unit: 'mm', width: REF_W + 2 * pad, height: combo.h + 2 * pad, pages: [{ elements: elements }] };
  }
  D.textCombos.sample = function (id) { return comboSample(COMBOS.find(function (c) { return c.id === id; })); };

  function comboPreview(app, combo) {
    return window.DtEngine.render(comboSample(combo), null, { mode: 'output', background: false, fonts: app.fonts, idPrefix: 'cb' + combo.id }).then(function (svg) { svg.removeAttribute('width'); svg.removeAttribute('height'); return svg; });
  }

  D.panels.register({
    id: 'text', title: say('Text'), label: say('Text'), icon: 'type', order: 30,
    build: function (host, api) {
      var app = api.app;
      var rows = [
        ['heading', say('Überschrift hinzufügen'), 'heading', 28, 700],
        ['subheading', say('Zwischenüberschrift hinzufügen'), 'subheading', 20, 600],
        ['body', say('Fließtext hinzufügen'), 'body', 15, 400],
      ];
      var list = D.ui.tiles(D.el('div', { class: 'dt-textadd' }), { columns: 1, look: 'row' });
      rows.forEach(function (r) {
        var family = app.familyFor(r[2]);
        var b = D.el('button', { type: 'button', class: 'dt-textadd__btn ' + D.fontClass(family), 'data-add': r[0], disabled: !app.editable(), title: say('Schrift: {0}', family) });
        b.appendChild(D.el('span', { class: 'dt-textadd__text', text: r[1], css: { 'font-size': r[3] + 'px', 'font-weight': String(r[4]) } }));
        D.ui.tile(b, function () { return { key: 'text:' + r[0], title: b.title, label: r[1], picture: D.textLine(r[3], r[4], family, r[1]), height: r[3] }; });
        b.addEventListener('click', function () {
          var id = app.addElement(r[0]);
          if (id) { D.canvas.startTextEdit(id, { selectAll: true }); }
        });
        list.appendChild(b);
      });
      host.appendChild(D.el('div', { class: 'dt-pbar' }, D.el('h3', { class: 'dt-psec__title', text: say('Text hinzufügen') })));
      host.appendChild(list);
      var hasBrand = app.brand && app.brand.fonts && (app.brand.fonts.heading || app.brand.fonts.subheading || app.brand.fonts.body);
      host.appendChild(D.el('p', { class: 'dt-pnote' }, hasBrand
        ? [say('Die Schriften kommen aus deiner Marke. '), D.el('a', { href: D.brandHref || '/Brand', target: '_blank', rel: 'noopener', text: say('Marke bearbeiten') })]
        : [say('Lege unter '), D.el('a', { href: D.brandHref || '/Brand', target: '_blank', rel: 'noopener', text: say('Marke') }), say(' deine Schriften fest: dann nutzen die Textvorlagen sie.')]));

      // "Weitere Schriften" (plan 5): only when the administrator switched the catalogue of fonts on
      if (app.canEdit && window.DtFontsMore) {
        var moreHost = D.el('div', { class: 'dt-pbar' });
        host.appendChild(moreHost);
        window.DtFontsMore.available().then(function (yes) {
          if (!yes || !document.contains(moreHost)) { return; }
          moreHost.appendChild(D.ui.textButton('plus', say('Weitere Schriften …'), function () { D.io.moreFonts(null); }, { cls: 'dt-textmore', disabled: !app.editable(), title: say('Freie Schriften aus Google Fonts hinzufügen') }));
        });
      }

      var combos = D.el('div', { class: 'dt-combolist' });
      host.appendChild(D.el('section', { class: 'dt-psec dt-psec--gap' }, [D.el('h3', { class: 'dt-psec__title', text: say('Schriftkombinationen') }), D.ui.chipRow({
        label: say('Anlässe der Schriftkombinationen'), value: occasion, items: [{ value: '', label: say('Alle') }].concat(OCCASIONS.map(function (o) { return { value: o[0], label: o[1] }; })),
        onPick: function (id) { occasion = id; drawCombos(); },
      }).el, combos]));
      // the engine draws a preview when its tile comes into view (a panel shows about eight of them)
      var draw = function (thumb, combo) {
        comboPreview(app, combo).then(function (svg) { D.empty(thumb); thumb.appendChild(svg); }, function () { thumb.appendChild(D.el('span', { class: 'dt-combo__fallback', text: combo.name })); });
      };
      var seen = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) { seen.unobserve(e.target); draw(e.target, COMBOS.find(function (c) { return c.id === e.target.parentNode.getAttribute('data-combo'); })); } });
      }, { rootMargin: '400px' }) : null;
      var comboTile = function (combo) {
        var thumb = D.el('span', { class: 'dt-combo__thumb', css: { 'aspect-ratio': (REF_W + 6) + ' / ' + (combo.h + 6) } });
        var tile = D.el('button', { type: 'button', class: 'dt-combo', role: 'listitem', 'data-combo': combo.id, title: combo.name, 'aria-label': say('{0} einfügen', combo.name), disabled: !app.editable() }, [thumb]);
        if (seen) { seen.observe(thumb); } else { draw(thumb, combo); }
        D.dnd.attach(tile, {
          ghost: function () { var c = thumb.cloneNode(true); c.classList.add('dt-combo__ghost'); return c; },
          onClick: function () { insertCombo(app, combo, null); },
          onDrop: function (x, y) { var t = D.canvas.dropTarget(x, y); if (t.kind === 'page' && !t.inside) { return; } insertCombo(app, combo, t.point); },
        });
        D.ui.tile(tile, function () { return { key: 'combo:' + combo.id, title: combo.name, picture: 'combo:' + combo.id, ratio: D.round((REF_W + 6) / (combo.h + 6), 3) }; },
          // nobody has seen this preview: the one under the pointer is drawn when it is needed
          { drag: function () { return Object.assign({}, tile._drag, { ghost: function () { var c = thumb.cloneNode(false); c.classList.add('dt-combo__ghost'); draw(c, combo); return c; } }); } });
        return tile;
      };
      var drawCombos = function () {
        if (seen) { seen.disconnect(); }
        D.empty(combos);
        OCCASIONS.filter(function (o) { return !occasion || o[0] === occasion; }).forEach(function (o) {
          if (!occasion) { combos.appendChild(D.el('h4', { class: 'dt-combolist__title', text: o[1] })); }
          combos.appendChild(D.ui.tiles(D.el('div', { class: 'dt-combos', role: 'list', 'aria-label': say('Schriftkombinationen: {0}', o[1]) }, COMBOS.filter(function (c) { return c.group === o[0]; }).map(comboTile)), { columns: 2, look: 'combo' }));
        });
      };
      drawCombos();
      host.appendChild(D.el('p', { class: 'dt-pnote', text: say('Doppelklicke einen Text auf der Seite, um ihn zu ändern.') }));
      api.on('readonly', function () { api.rebuild(); });
      api.on('brand', function () { api.rebuild(); });
      api.on('fonts', function () { api.rebuild(); });
    },
  });
})();
