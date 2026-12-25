/*!
 * MatCan PDF writer: turns the SVG pages of DtEngine into ONE PDF file in the browser (nothing is sent to a server, no dependency except the font reader below).
 *
 * The engine stays the only renderer: this file reads the SVG that DtEngine.render() made and writes the same drawing with the means of PDF.
 *   shapes, icons, codes, gradients, clips, opacity   vectors (PDF paths, axial/radial shadings, clip paths, transparency groups)
 *   text       real, embedded fonts. fontkit (lib/fontkit-*.min.js, loaded when the first PDF is made) reads the font file (TTF, OTF, WOFF, WOFF2, a weight of a variable font) and shapes the
 *              words; this file writes the outlines of the used glyphs into a small TrueType font. Why not loose outlines plus an invisible text layer: a font holds every glyph once, so the file
 *              is smaller, the words can be searched, copied and read aloud as they stand, and every viewer draws them sharp. WHERE a glyph stands comes from the browser (getStartPositionOfChar
 *              on a copy of the text), never from a second layout: kerning, letter spacing, alignment and curved text are exactly those of the engine.
 *   pictures   a JPEG goes in as it is (with its colour profile, turned the way its EXIF says), other pictures as pixels with their transparency, an SVG picture (motif, flag, seal) as vectors.
 *   the rest   what PDF cannot do (blur, colour filters, an SVG with masks or patterns) is drawn by the browser at 300 dpi: only that piece, the soft shadow of a text is a picture below a text
 *              that stays text. A character that the font does not have (an emoji, a star) comes from a font of the system, which no script may read: a picture at 600 dpi with invisible text on it.
 *
 * API: window.DtPdf = { fromDesign(doc, values, opts), create(opts), preload() }
 *   fromDesign(doc, values, { pages: [0, 2], assetUrl, fonts, icon, title, lang, bleed (mm, 0 = none; adds crop marks), onPage(n, total) }) -> Promise<Blob>: every page of a design in its real size.
 *   create({ title, lang, fonts }) -> { addPage({ width, height (mm), items: [{ svg, x, y, w, h (mm) }], marks: path data in mm }), finish() -> Promise<Blob> }: pages of paper with drawn
 *   labels on them (the run page of a series). The same svg on several places is written once.
 */
(function (global) {
  'use strict';

  const FONTKIT_URL = '/lib/fontkit-3.1.1.min.js'; // the version is in the name: the service worker keeps the file for as long as the app has it
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';
  const RASTER_DPI = 300;
  const MAX_RASTER_PIXELS = 16e6;
  const PT_PER_MM = 72 / 25.4;
  const PT_PER_PX = 0.75;
  const KAPPA = 0.5522847498;
  const IDENTITY = [1, 0, 0, 1, 0, 0];
  // Letters that need the joining, reordering or direction of a full text engine: the browser draws them (as a picture), a wrong order would be worse than pixels.
  const COMPLEX_SCRIPT = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u0f00-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/;
  const INVISIBLE = /^[\s\u00a0\u00ad\u034f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]$/u;

  /** Something PDF (or this file) cannot express: the caller draws that piece as a picture instead. */
  class Unsupported extends Error { }

  // ------------------------------------------------------------------------------------------------------------
  // Small helpers: numbers, matrices, colours
  // ------------------------------------------------------------------------------------------------------------

  function num(value, decimals) {
    if (!Number.isFinite(value)) return '0';
    const text = value.toFixed(decimals);
    const short = text.indexOf('.') < 0 ? text : text.replace(/\.?0+$/, '');
    return short === '-0' || short === '' ? '0' : short;
  }

  /** a, then b inside it (the order of nested groups): point -> b -> a. */
  function multiply(a, b) {
    return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  }
  function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  function scaleOf(m) { return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || Math.hypot(m[0], m[1]); }
  function isIdentity(m) { return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0; }

  /** The box around a box that went through a matrix. */
  function mapBox(m, b) {
    const xs = [];
    const ys = [];
    for (const [x, y] of [[b.x1, b.y1], [b.x2, b.y1], [b.x1, b.y2], [b.x2, b.y2]]) { const p = apply(m, x, y); xs.push(p[0]); ys.push(p[1]); }
    return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
  }
  function union(a, b) { return !a ? b : (!b ? a : { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) }); }
  function intersect(a, b) {
    if (!a) return b;
    const r = { x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) };
    return r.x2 > r.x1 && r.y2 > r.y1 ? r : { x1: r.x1, y1: r.y1, x2: r.x1, y2: r.y1 };
  }

  function parseTransform(text) {
    let m = IDENTITY;
    for (const part of String(text || '').matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
      const v = (part[2].match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) || []).map(Number);
      const kind = part[1];
      if (kind === 'matrix' && v.length === 6) m = multiply(m, v);
      else if (kind === 'translate') m = multiply(m, [1, 0, 0, 1, v[0] || 0, v[1] || 0]);
      else if (kind === 'scale') m = multiply(m, [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0]);
      else if (kind === 'rotate') {
        const a = v[0] * Math.PI / 180;
        const r = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        m = v.length > 2 ? multiply(multiply(multiply(m, [1, 0, 0, 1, v[1], v[2]]), r), [1, 0, 0, 1, -v[1], -v[2]]) : multiply(m, r);
      } else if (kind === 'skewX') m = multiply(m, [1, 0, Math.tan(v[0] * Math.PI / 180), 1, 0, 0]);
      else if (kind === 'skewY') m = multiply(m, [1, Math.tan(v[0] * Math.PI / 180), 0, 1, 0, 0]);
      else throw new Unsupported('transform ' + kind);
    }
    return m;
  }

  const colours = new Map();
  let colourContext = null;

  /** Any CSS colour -> { r, g, b (0..1), a }. Hex is read here, the rest (names, rgb(), hsl()) by a canvas. */
  function parseColour(value) {
    const key = String(value).trim().toLowerCase();
    if (colours.has(key)) return colours.get(key);
    let hex = /^#([0-9a-f]{3,8})$/.exec(key);
    let result = null;
    if (!hex) {
      if (!colourContext) colourContext = document.createElement('canvas').getContext('2d');
      colourContext.fillStyle = '#010203';
      colourContext.fillStyle = key;
      const read = String(colourContext.fillStyle);
      hex = read !== '#010203' || key === '#010203' ? /^#([0-9a-f]{6})$/.exec(read) : null;
      const rgba = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)[,\s/]+([\d.]+)\s*\)$/.exec(read);
      if (rgba) result = { r: rgba[1] / 255, g: rgba[2] / 255, b: rgba[3] / 255, a: Number(rgba[4]) };
    }
    if (hex) {
      const h = hex[1].length < 6 ? hex[1].replace(/./g, '$&$&') : hex[1];
      const v = i => parseInt(h.slice(i, i + 2), 16) / 255;
      result = { r: v(0), g: v(2), b: v(4), a: h.length === 8 ? v(6) : 1 };
    }
    colours.set(key, result);
    return result;
  }

  function rgb(c) { return num(c.r, 4) + ' ' + num(c.g, 4) + ' ' + num(c.b, 4); }

  // ------------------------------------------------------------------------------------------------------------
  // Paths: SVG geometry -> [op, ...numbers] with the operations M, L, C, Z (absolute)
  // ------------------------------------------------------------------------------------------------------------

  /** One arc of an SVG path as cubic curves (SVG 1.1, appendix F.6). */
  function arcToCubics(out, x1, y1, rx, ry, angle, large, sweep, x2, y2) {
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    if (x1 === x2 && y1 === y2) return;
    if (!rx || !ry) { out.push(['L', x2, y2]); return; }
    const phi = angle * Math.PI / 180;
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const dx = (x1 - x2) / 2;
    const dy = (y1 - y2) / 2;
    const xp = cos * dx + sin * dy;
    const yp = -sin * dx + cos * dy;
    const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
    if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
    const top = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
    const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top / (rx * rx * yp * yp + ry * ry * xp * xp)));
    const cxp = k * rx * yp / ry;
    const cyp = -k * ry * xp / rx;
    const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
    const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    const start = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
    let delta = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - start;
    if (sweep && delta < 0) delta += 2 * Math.PI;
    if (!sweep && delta > 0) delta -= 2 * Math.PI;
    const pieces = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
    const step = delta / pieces;
    const t = 4 / 3 * Math.tan(step / 4);
    const at = (ux, uy) => [cx + cos * rx * ux - sin * ry * uy, cy + sin * rx * ux + cos * ry * uy];
    for (let i = 0; i < pieces; i++) {
      const a = start + i * step;
      const b = a + step;
      const c1 = at(Math.cos(a) - t * Math.sin(a), Math.sin(a) + t * Math.cos(a));
      const c2 = at(Math.cos(b) + t * Math.sin(b), Math.sin(b) - t * Math.cos(b));
      const end = i === pieces - 1 ? [x2, y2] : at(Math.cos(b), Math.sin(b));
      out.push(['C', c1[0], c1[1], c2[0], c2[1], end[0], end[1]]);
    }
  }

  const PATH_NUMBER = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
  const PATH_FLAG = /[\s,]*([01])/y;
  const PATH_COMMAND = /[\s,]*([MmLlHhVvCcSsQqTtAaZz])/y;
  const PATH_ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

  function parsePath(d) {
    const out = [];
    const text = String(d || '');
    let pos = 0;
    const read = pattern => {
      pattern.lastIndex = pos;
      const m = pattern.exec(text);
      if (!m) return null;
      pos = pattern.lastIndex;
      return m[1];
    };
    let x = 0;
    let y = 0;
    let sx = 0;
    let sy = 0;
    let lastC = null; // the last control point of C/S, of Q/T: S and T mirror it
    let lastQ = null;
    let command = read(PATH_COMMAND);
    while (command) {
      const upper = command.toUpperCase();
      const rel = command !== upper;
      const n = PATH_ARGS[upper];
      const v = [];
      for (let i = 0; i < n; i++) {
        const t = upper === 'A' && (i === 3 || i === 4) ? read(PATH_FLAG) : read(PATH_NUMBER);
        if (t === null) return out; // an error ends the drawing there, as in a browser
        v.push(Number(t));
      }
      const dx = rel ? x : 0;
      const dy = rel ? y : 0;
      let c = null;
      let q = null;
      if (upper === 'M') { x = sx = v[0] + dx; y = sy = v[1] + dy; out.push(['M', x, y]); }
      else if (upper === 'L') { x = v[0] + dx; y = v[1] + dy; out.push(['L', x, y]); }
      else if (upper === 'H') { x = v[0] + dx; out.push(['L', x, y]); }
      else if (upper === 'V') { y = v[0] + dy; out.push(['L', x, y]); }
      else if (upper === 'C' || upper === 'S') {
        const first = upper === 'C' ? [v[0] + dx, v[1] + dy] : (lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y]);
        const o = upper === 'C' ? 2 : 0;
        c = [v[o] + dx, v[o + 1] + dy];
        x = v[o + 2] + dx;
        y = v[o + 3] + dy;
        out.push(['C', first[0], first[1], c[0], c[1], x, y]);
      } else if (upper === 'Q' || upper === 'T') {
        q = upper === 'Q' ? [v[0] + dx, v[1] + dy] : (lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y]);
        const o = upper === 'Q' ? 2 : 0;
        const ex = v[o] + dx;
        const ey = v[o + 1] + dy;
        out.push(['C', x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y), ex + 2 / 3 * (q[0] - ex), ey + 2 / 3 * (q[1] - ey), ex, ey]);
        x = ex;
        y = ey;
      } else if (upper === 'A') {
        const ex = v[5] + dx;
        const ey = v[6] + dy;
        arcToCubics(out, x, y, v[0], v[1], v[2], v[3], v[4], ex, ey);
        x = ex;
        y = ey;
      } else { x = sx; y = sy; out.push(['Z']); }
      lastC = c;
      lastQ = q;
      const next = read(PATH_COMMAND);
      if (next) command = next;
      else if (upper === 'Z' || pos >= text.length || !/[\d.+-]/.test(text.slice(pos).trimStart().replace(/^,/, '')[0] || '')) break;
      else if (upper === 'M') command = rel ? 'l' : 'L'; // more pairs after a move are lines
    }
    return out;
  }

  function rectPath(x, y, w, h, rx, ry) {
    if (!(w > 0) || !(h > 0)) return [];
    if (!(rx > 0) || !(ry > 0)) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
    rx = Math.min(rx, w / 2);
    ry = Math.min(ry, h / 2);
    const kx = rx * (1 - KAPPA);
    const ky = ry * (1 - KAPPA);
    return [
      ['M', x + rx, y], ['L', x + w - rx, y], ['C', x + w - kx, y, x + w, y + ky, x + w, y + ry],
      ['L', x + w, y + h - ry], ['C', x + w, y + h - ky, x + w - kx, y + h, x + w - rx, y + h],
      ['L', x + rx, y + h], ['C', x + kx, y + h, x, y + h - ky, x, y + h - ry],
      ['L', x, y + ry], ['C', x, y + ky, x + kx, y, x + rx, y], ['Z'],
    ];
  }

  function ellipsePath(cx, cy, rx, ry) {
    if (!(rx > 0) || !(ry > 0)) return [];
    const kx = rx * KAPPA;
    const ky = ry * KAPPA;
    return [
      ['M', cx + rx, cy], ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry], ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
      ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry], ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy], ['Z'],
    ];
  }

  function mapPath(segments, m) {
    return segments.map(s => {
      const r = [s[0]];
      for (let i = 1; i < s.length; i += 2) r.push(...apply(m, s[i], s[i + 1]));
      return r;
    });
  }

  /** The exact box of a path (the extremes of the curves, not their control points): gradients of SVG pictures are placed by it. */
  function pathBox(segments) {
    let box = null;
    let x = 0;
    let y = 0;
    const add = (px, py) => { box = union(box, { x1: px, y1: py, x2: px, y2: py }); };
    for (const s of segments) {
      if (s[0] === 'Z') continue;
      if (s[0] === 'C') {
        add(x, y);
        for (const axis of [0, 1]) {
          const p = [axis ? y : x, s[1 + axis], s[3 + axis], s[5 + axis]];
          const a = -p[0] + 3 * p[1] - 3 * p[2] + p[3];
          const b = 2 * (p[0] - 2 * p[1] + p[2]);
          const c = p[1] - p[0];
          const roots = Math.abs(a) < 1e-12 ? (b ? [-c / b] : []) : (b * b - 4 * a * c >= 0 ? [(-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a), (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a)] : []);
          for (const t of roots) {
            if (t <= 0 || t >= 1) continue;
            const u = 1 - t;
            const at = i => u * u * u * [x, y][i] + 3 * u * u * t * s[1 + i] + 3 * u * t * t * s[3 + i] + t * t * t * s[5 + i];
            add(at(0), at(1));
          }
        }
      }
      x = s[s.length - 2];
      y = s[s.length - 1];
      add(x, y);
    }
    return box;
  }

  // ------------------------------------------------------------------------------------------------------------
  // The file: numbered objects, streams, cross-reference table
  // ------------------------------------------------------------------------------------------------------------

  const encoder = new TextEncoder();

  function latin1(text) {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 255;
    return bytes;
  }

  /** A text of the document information: UTF-16 with a byte order mark, as hex. */
  function pdfText(text) {
    let hex = 'FEFF';
    for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    return '<' + hex + '>';
  }

  async function deflate(bytes) {
    if (typeof CompressionStream !== 'function') return null; // an old browser: the stream stays unpacked, the file is larger
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate')); // zlib format = FlateDecode
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  class PdfFile {
    constructor() { this.objects = []; }
    reserve() { this.objects.push(null); return this.objects.length; }
    set(ref, body) { this.objects[ref - 1] = [latin1(body)]; }
    add(body) { const ref = this.reserve(); this.set(ref, body); return ref; }
    /** `dict` = the entries of the dictionary without Length; `filtered` = the data is packed already (a JPEG). */
    async stream(dict, data, filtered, into) {
      const ref = into || this.reserve();
      let bytes = typeof data === 'string' ? latin1(data) : data;
      let filter = '';
      if (!filtered) {
        const packed = await deflate(bytes);
        if (packed && packed.length < bytes.length) { bytes = packed; filter = '/Filter/FlateDecode'; }
      }
      this.objects[ref - 1] = [latin1('<<' + dict + filter + '/Length ' + bytes.length + '>>stream\n'), bytes, latin1('\nendstream')];
      return ref;
    }
    blob(root, info) {
      const parts = [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])]; // %PDF-1.7 and a line that says "binary"
      let offset = parts[0].length;
      const push = bytes => { parts.push(bytes); offset += bytes.length; };
      const table = ['0000000000 65535 f \n'];
      this.objects.forEach((object, i) => {
        table.push(String(offset).padStart(10, '0') + ' 00000 n \n');
        push(latin1((i + 1) + ' 0 obj\n'));
        (object || [latin1('null')]).forEach(push);
        push(latin1('\nendobj\n'));
      });
      const start = offset;
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      push(latin1('xref\n0 ' + table.length + '\n' + table.join('') + 'trailer\n<</Size ' + table.length + '/Root ' + root + ' 0 R/Info ' + info + ' 0 R/ID[<' + id + '><' + id + '>]>>\nstartxref\n' + start + '\n%%EOF\n'));
      return new Blob(parts, { type: 'application/pdf' });
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // Fonts
  // ------------------------------------------------------------------------------------------------------------

  let fontkitPromise = null;

  function loadFontkit() {
    if (global.fontkit) return Promise.resolve(global.fontkit);
    if (!fontkitPromise) {
      fontkitPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = FONTKIT_URL;
        script.onload = () => (global.fontkit ? resolve(global.fontkit) : reject(new Error('fontkit is not there')));
        script.onerror = () => { script.remove(); fontkitPromise = null; reject(new Error('fontkit could not be loaded')); };
        document.head.appendChild(script);
      });
    }
    return fontkitPromise;
  }

  const files = new Map(); // address -> Promise<{ bytes, type }>: fonts and pictures, one time per page of the app

  function fetchFile(url) {
    if (!files.has(url)) {
      const promise = /^data:/i.test(url) ? Promise.resolve(readDataUrl(url)) : fetch(url, { credentials: 'same-origin' }).then(async r => {
        if (!r.ok) throw new Error('File not found: ' + r.status);
        return { bytes: new Uint8Array(await r.arrayBuffer()), type: (r.headers.get('content-type') || '').split(';')[0].trim() };
      });
      files.set(url, promise);
      promise.catch(() => files.delete(url));
    }
    return files.get(url);
  }

  function readDataUrl(url) {
    const m = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/i.exec(url);
    if (!m) throw new Unsupported('data address');
    const bytes = /;base64/i.test(m[2]) ? latin1(atob(decodeURIComponent(m[3]).replace(/\s+/g, ''))) : encoder.encode(decodeURIComponent(m[3]));
    return { bytes, type: m[1].toLowerCase() };
  }

  function toDataUrl(bytes, type) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([bytes], { type }));
    });
  }

  function weightRange(weight) {
    const n = String(weight === undefined || weight === null ? 400 : weight).match(/\d+/g);
    if (!n) return /bold/i.test(String(weight)) ? [700, 700] : [400, 400];
    return [Number(n[0]), Number(n[1] || n[0])];
  }

  /** The face the browser takes for a family, weight and style (the rules of pickFace in dt-engine.js). */
  function pickFace(list, family, weight, italic) {
    const wanted = family.toLowerCase();
    let faces = (list || []).filter(f => f && typeof f.url === 'string' && f.url && String(f.family).trim().toLowerCase() === wanted)
      .map(f => { const r = weightRange(f.weight); return { family: f.family, url: f.url, min: Math.min(...r), max: Math.max(...r), italic: /italic|oblique/i.test(String(f.style || '')) }; });
    const same = faces.filter(f => f.italic === italic);
    if (same.length) faces = same;
    let best = null;
    let distance = Infinity;
    for (const f of faces) {
      const d = weight < f.min ? f.min - weight : (weight > f.max ? weight - f.max : 0);
      if (d < distance) { best = f; distance = d; }
    }
    return best;
  }

  /** Points of a glyph for a TrueType outline: quadratic curves; the cubic ones of a PostScript font are split until a quadratic one fits. */
  function trueTypeContours(path, upem) {
    const contours = [];
    let points = null;
    let x = 0;
    let y = 0;
    const tolerance = upem / 2000;
    const on = (px, py) => { points.push([Math.round(px), Math.round(py), 1]); x = px; y = py; };
    const cubic = (x1, y1, x2, y2, x3, y3, depth) => {
      // the distance between a cubic curve and its best quadratic one
      const error = Math.hypot(x3 - 3 * x2 + 3 * x1 - x, y3 - 3 * y2 + 3 * y1 - y) * Math.sqrt(3) / 36;
      if (error <= tolerance || depth > 5) {
        points.push([Math.round((3 * (x1 + x2) - x - x3) / 4), Math.round((3 * (y1 + y2) - y - y3) / 4), 0]);
        on(x3, y3);
        return;
      }
      const a = [(x + x1) / 2, (y + y1) / 2];
      const b = [(x1 + x2) / 2, (y1 + y2) / 2];
      const c = [(x2 + x3) / 2, (y2 + y3) / 2];
      const d = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const e = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
      const m = [(d[0] + e[0]) / 2, (d[1] + e[1]) / 2];
      cubic(a[0], a[1], d[0], d[1], m[0], m[1], depth + 1);
      cubic(e[0], e[1], c[0], c[1], x3, y3, depth + 1);
    };
    const close = () => {
      if (!points) return;
      const first = points[0];
      const last = points[points.length - 1];
      if (points.length > 1 && last[2] && first[0] === last[0] && first[1] === last[1]) points.pop();
      if (points.length > 2) contours.push(points);
      points = null;
    };
    for (const { command, args: a } of path.commands) {
      if (command === 'moveTo') { close(); points = []; on(a[0], a[1]); }
      else if (command === 'closePath') close();
      else {
        if (!points) { points = []; on(x, y); }
        if (command === 'lineTo') on(a[0], a[1]);
        else if (command === 'quadraticCurveTo') { points.push([Math.round(a[0]), Math.round(a[1]), 0]); on(a[2], a[3]); }
        else cubic(a[0], a[1], a[2], a[3], a[4], a[5], 0);
      }
    }
    close();
    return contours;
  }

  /** Writes the used glyphs as a TrueType font with the tables a PDF needs (glyf, loca, head, hhea, hmtx, maxp). */
  function writeTrueType(glyphs, upem, ascent, descent) {
    const outlines = [];
    const offsets = [0];
    let size = 0;
    let maxPoints = 0;
    let maxContours = 0;
    const box = { x1: 0, y1: 0, x2: 0, y2: 0 };
    const lefts = [];
    for (const glyph of glyphs) {
      const contours = glyph.path ? trueTypeContours(glyph.path, upem) : [];
      const points = contours.flat();
      let bytes = new Uint8Array(0);
      let left = 0;
      if (points.length) {
        const xs = points.map(p => p[0]);
        const ys = points.map(p => p[1]);
        const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        left = b[0];
        box.x1 = Math.min(box.x1, b[0]); box.y1 = Math.min(box.y1, b[1]); box.x2 = Math.max(box.x2, b[2]); box.y2 = Math.max(box.y2, b[3]);
        maxPoints = Math.max(maxPoints, points.length);
        maxContours = Math.max(maxContours, contours.length);
        const flags = [];
        const x = [];
        const y = [];
        let px = 0;
        let py = 0;
        for (const p of points) {
          let flag = p[2];
          const dx = p[0] - px;
          const dy = p[1] - py;
          if (dx === 0) flag |= 16; else if (Math.abs(dx) < 256) { flag |= 2 | (dx > 0 ? 16 : 0); x.push(Math.abs(dx)); } else x.push(dx >> 8 & 255, dx & 255);
          if (dy === 0) flag |= 32; else if (Math.abs(dy) < 256) { flag |= 4 | (dy > 0 ? 32 : 0); y.push(Math.abs(dy)); } else y.push(dy >> 8 & 255, dy & 255);
          flags.push(flag);
          px = p[0];
          py = p[1];
        }
        const head = 10 + 2 * contours.length + 2;
        const length = head + flags.length + x.length + y.length;
        bytes = new Uint8Array(length + (4 - length % 4) % 4);
        const view = new DataView(bytes.buffer);
        view.setInt16(0, contours.length);
        b.forEach((v, i) => view.setInt16(2 + 2 * i, v));
        let end = -1;
        contours.forEach((c, i) => { end += c.length; view.setUint16(10 + 2 * i, end); });
        bytes.set(flags, head);
        bytes.set(x, head + flags.length);
        bytes.set(y, head + flags.length + x.length);
      }
      lefts.push(left);
      outlines.push(bytes);
      size += bytes.length;
      offsets.push(size);
    }
    const table = (length, fill) => { const bytes = new Uint8Array(length); fill(new DataView(bytes.buffer), bytes); return bytes; };
    const maxAdvance = Math.max(...glyphs.map(g => Math.round(g.advance)));
    const tables = {
      glyf: table(Math.max(4, size), (v, bytes) => outlines.forEach((o, i) => bytes.set(o, offsets[i]))),
      head: table(54, v => {
        v.setUint32(0, 0x00010000); v.setUint32(4, 0x00010000); v.setUint32(12, 0x5f0f3cf5); v.setUint16(16, 3); v.setUint16(18, upem);
        v.setInt16(36, box.x1); v.setInt16(38, box.y1); v.setInt16(40, box.x2); v.setInt16(42, box.y2);
        v.setUint16(46, 3); v.setInt16(48, 2); v.setInt16(50, 1); // smallest readable size, direction, long offsets
      }),
      hhea: table(36, v => {
        v.setUint32(0, 0x00010000); v.setInt16(4, ascent); v.setInt16(6, descent); v.setUint16(10, maxAdvance); v.setInt16(18, 1); v.setUint16(34, glyphs.length);
      }),
      hmtx: table(4 * glyphs.length, v => glyphs.forEach((g, i) => { v.setUint16(4 * i, Math.max(0, Math.round(g.advance))); v.setInt16(4 * i + 2, lefts[i]); })),
      loca: table(4 * offsets.length, v => offsets.forEach((o, i) => v.setUint32(4 * i, o))),
      maxp: table(32, v => { v.setUint32(0, 0x00010000); v.setUint16(4, glyphs.length); v.setUint16(6, maxPoints); v.setUint16(8, maxContours); v.setUint16(14, 2); }),
    };
    const names = Object.keys(tables).sort();
    const sum = bytes => { let s = 0; for (let i = 0; i < bytes.length; i++) s = (s + (bytes[i] << (24 - 8 * (i % 4)) >>> 0)) >>> 0; return s; };
    const pad = n => n + (4 - n % 4) % 4;
    let offset = 12 + 16 * names.length;
    const font = new Uint8Array(names.reduce((s, n) => s + pad(tables[n].length), offset));
    const view = new DataView(font.buffer);
    view.setUint32(0, 0x00010000);
    view.setUint16(4, names.length);
    view.setUint16(6, 64);
    view.setUint16(8, 2);
    view.setUint16(10, 16 * names.length - 64);
    let headAt = 0;
    names.forEach((name, i) => {
      const bytes = tables[name];
      font.set(latin1(name), 12 + 16 * i);
      view.setUint32(16 + 16 * i, sum(bytes));
      view.setUint32(20 + 16 * i, offset);
      view.setUint32(24 + 16 * i, bytes.length);
      font.set(bytes, offset);
      if (name === 'head') headAt = offset;
      offset += pad(bytes.length);
    });
    view.setUint32(headAt + 8, (0xb1b0afba - sum(font)) >>> 0);
    return { bytes: font, box };
  }

  /** One face in one weight, with the glyphs the document uses. A glyph that stands for different characters gets one number per meaning, so that copied text is right.
   *  Letter spacing is part of the widths, one font entry per spacing with the same font program: a gap that is written as a gap makes a reader find "G E B U R T S T A G". */
  class PdfFont {
    constructor(name, kit) {
      this.name = name;
      this.kit = kit;
      this.upem = kit.unitsPerEm;
      this.numbers = new Map();
      this.glyphs = [{ path: null, advance: kit.unitsPerEm / 2, text: '' }];
      this.spacings = new Map();
    }
    number(glyph, text) {
      const key = glyph.id + '|' + text;
      let n = this.numbers.get(key);
      if (n === undefined) {
        n = this.glyphs.length;
        this.numbers.set(key, n);
        this.glyphs.push({ path: glyph.path, advance: glyph.advanceWidth, text });
      }
      return n;
    }
    /** The width as the file states it (1/1000 em). */
    width(n) { return Math.round(this.glyphs[n].advance * 10000 / this.upem) / 10; }
    async write(file, index) {
      const k = 1000 / this.upem;
      const ascent = Math.round(this.kit.ascent);
      const descent = Math.round(this.kit.descent);
      const font = writeTrueType(this.glyphs, this.upem, ascent, descent);
      let tag = '';
      for (let i = 0, n = index + 1; i < 6; i++) { tag = String.fromCharCode(65 + n % 26) + tag; n = Math.floor(n / 26); }
      const name = tag + '+' + (this.name.normalize('NFD').replace(/[^A-Za-z0-9-]/g, '') || 'Font');
      const program = await file.stream('/Length1 ' + font.bytes.length, font.bytes);
      const b = font.box;
      const descriptor = file.add('<</Type/FontDescriptor/FontName/' + name + '/Flags 4/FontBBox[' + [b.x1, b.y1, b.x2, b.y2].map(v => Math.round(v * k)).join(' ') + ']/ItalicAngle ' + num(this.kit.italicAngle || 0, 1)
        + '/Ascent ' + Math.round(ascent * k) + '/Descent ' + Math.round(descent * k) + '/CapHeight ' + Math.round((this.kit.capHeight || ascent) * k) + '/StemV 80/FontFile2 ' + program + ' 0 R>>');
      const hex = n => n.toString(16).toUpperCase().padStart(4, '0');
      const lines = [];
      this.glyphs.forEach((g, i) => { if (g.text) lines.push('<' + hex(i) + '><' + Array.from({ length: g.text.length }, (v, c) => hex(g.text.charCodeAt(c))).join('') + '>'); });
      let map = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo<</Registry(Adobe)/Ordering(UCS)/Supplement 0>>def\n/CMapName/Adobe-Identity-UCS def\n/CMapType 2 def\n'
        + '1 begincodespacerange\n<0000><FFFF>\nendcodespacerange\n';
      for (let i = 0; i < lines.length; i += 100) { const part = lines.slice(i, i + 100); map += part.length + ' beginbfchar\n' + part.join('\n') + '\nendbfchar\n'; }
      const unicode = await file.stream('', map + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend');
      for (const { ref, spacing } of this.spacings.values()) {
        const child = file.add('<</Type/Font/Subtype/CIDFontType2/BaseFont/' + name + '/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ' + descriptor
          + ' 0 R/DW 500/W[0[' + this.glyphs.map((g, i) => num(this.width(i) + spacing, 1)).join(' ') + ']]/CIDToGIDMap/Identity>>');
        file.set(ref, '<</Type/Font/Subtype/Type0/BaseFont/' + name + '/Encoding/Identity-H/DescendantFonts[' + child + ' 0 R]/ToUnicode ' + unicode + ' 0 R>>');
      }
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // Pictures
  // ------------------------------------------------------------------------------------------------------------

  /** Size, colours, colour profile and orientation of a JPEG, or null when it is none that can go in as it is. */
  function readJpeg(b) {
    if (b[0] !== 0xff || b[1] !== 0xd8) return null;
    const info = { width: 0, height: 0, components: 0, orientation: 1, adobe: false, profile: null };
    const profile = [];
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      if (marker === 0xda || marker === 0xd9) break;
      const length = b[i + 2] << 8 | b[i + 3];
      const at = i + 4;
      const text = n => String.fromCharCode(...b.subarray(at, at + n));
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (b[at] !== 8 || marker > 0xc2) return null; // 12 bit, lossless, arithmetic: not for a PDF
        info.height = b[at + 1] << 8 | b[at + 2];
        info.width = b[at + 3] << 8 | b[at + 4];
        info.components = b[at + 5];
      } else if (marker === 0xe1 && text(4) === 'Exif') {
        const view = new DataView(b.buffer, b.byteOffset + at + 6, length - 8);
        try {
          const little = view.getUint16(0) === 0x4949;
          const dir = view.getUint32(4, little);
          for (let n = view.getUint16(dir, little), e = dir + 2; n > 0; n--, e += 12) if (view.getUint16(e, little) === 0x0112) info.orientation = view.getUint16(e + 8, little) || 1;
        } catch (e) { /* a broken header says nothing about the orientation */ }
      } else if (marker === 0xe2 && text(11) === 'ICC_PROFILE') profile[b[at + 12]] = b.subarray(at + 14, i + 2 + length);
      else if (marker === 0xee && text(5) === 'Adobe') info.adobe = true;
      i += 2 + length;
    }
    if (!info.width || !info.height || ![1, 3, 4].includes(info.components)) return null;
    const parts = profile.filter(Boolean);
    if (parts.length) {
      const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
      parts.reduce((o, p) => { all.set(p, o); return o + p.length; }, 0);
      const space = String.fromCharCode(...all.subarray(16, 20));
      if (space === { 1: 'GRAY', 3: 'RGB ', 4: 'CMYK' }[info.components]) info.profile = all;
    }
    return info;
  }

  // Unit square -> unit square for the eight orientations of EXIF (PDF images stand on their lower edge: y goes up).
  const ORIENTATION = { 1: IDENTITY, 2: [-1, 0, 0, 1, 1, 0], 3: [-1, 0, 0, -1, 1, 1], 4: [1, 0, 0, -1, 0, 1], 5: [0, -1, -1, 0, 1, 1], 6: [0, -1, 1, 0, 0, 1], 7: [0, 1, 1, 0, 0, 0], 8: [0, 1, -1, 0, 1, 0] };

  function isSvg(file) {
    if (/svg/i.test(file.type)) return true;
    const start = new TextDecoder().decode(file.bytes.subarray(0, 400)).trimStart();
    return start[0] === '<' && /<svg[\s>]/i.test(new TextDecoder().decode(file.bytes.subarray(0, 4000)));
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('The picture could not be read'));
      img.src = src;
    });
  }

  let ownFit = null;

  /**
   * Chromium does not follow the SVG standard for an SVG picture that fills its box (preserveAspectRatio "slice"): it gives the picture the box as its viewport, so the picture is fitted in as a whole
   * by its own rule. The file shows what the person sees, so the browser is asked once: is the edge of a wide red picture in a square box drawn?
   */
  function picturesFitThemselves() {
    if (!ownFit) {
      const inner = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="' + SVG_NS + '" viewBox="0 0 40 20"><rect width="40" height="20" fill="red"/></svg>');
      const outer = '<svg xmlns="' + SVG_NS + '" width="20" height="20"><image width="20" height="20" preserveAspectRatio="xMidYMid slice" href="' + inner + '"/></svg>';
      ownFit = loadImage('data:image/svg+xml,' + encodeURIComponent(outer)).then(async img => {
        try { await img.decode(); } catch (e) { /* loaded is enough */ }
        const context = canvasOf(20, 20).getContext('2d');
        context.drawImage(img, 0, 0);
        return context.getImageData(10, 2, 1, 1).data[3] < 128;
      }).catch(() => false);
    }
    return ownFit;
  }

  async function withBlobUrl(bytes, type, use) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    try { return await use(url); } finally { URL.revokeObjectURL(url); }
  }

  function canvasOf(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
  }

  /** The rows of a picture with the PNG predictors: neighbouring pixels are alike, so the differences pack much better. */
  function predict(data, width, height, channels) {
    const row = width * channels;
    const out = new Uint8Array((row + 1) * height);
    const tries = [new Uint8Array(row), new Uint8Array(row), new Uint8Array(row)];
    for (let y = 0; y < height; y++) {
      const at = y * row;
      const sums = [0, 0, 0];
      for (let i = 0; i < row; i++) {
        const v = data[at + i];
        const a = i >= channels ? data[at + i - channels] : 0;
        const b = y ? data[at + i - row] : 0;
        const c = y && i >= channels ? data[at + i - row - channels] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const guess = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
        tries[0][i] = v - a; tries[1][i] = v - b; tries[2][i] = v - guess;
        for (let k = 0; k < 3; k++) { const t = tries[k][i]; sums[k] += t < 128 ? t : 256 - t; }
      }
      const best = sums[1] <= sums[0] && sums[1] <= sums[2] ? 1 : (sums[0] <= sums[2] ? 0 : 2);
      out[y * (row + 1)] = [1, 2, 4][best];
      out.set(tries[best], y * (row + 1) + 1);
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------------------------
  // One stream of drawing operations (a page, or a form that pages and other forms use)
  // ------------------------------------------------------------------------------------------------------------

  const UNKNOWN = { fill: null, stroke: null, width: null, cap: null, join: null, miter: null, dash: null, alpha: null, mode: null };
  const DEFAULTS = { fill: null, stroke: null, width: null, cap: 0, join: 0, miter: 10, dash: '[]0', alpha: '1/1', mode: 0 };

  class Canvas {
    /** `scale` = points per unit of this stream; `mono` = everything is drawn in this one colour (a hard shadow); `outlines` = letters are drawn as paths, not as text (a copy that nobody shall find twice). */
    constructor(pdf, scale, mono, outlines) {
      this.pdf = pdf;
      this.baseScale = scale;
      this.mono = mono || null;
      this.outlines = Boolean(mono || outlines);
      this.out = [];
      this.resources = { ExtGState: new Map(), Font: new Map(), XObject: new Map(), Pattern: new Map() };
      this.ctm = IDENTITY;
      this.clip = null;      // the box of the clip paths, in the units of the stream
      this.box = null;       // what is painted
      this.clear = false;    // something is see-through: copies must not overlap (the bleed)
      this.shape = null;     // the same without the width of strokes and without text (does an element end at the edge of the page?)
      this.state = Object.assign({}, UNKNOWN); // a form starts with whatever the page had: say everything once
      this.stack = [];
      this.precision();
    }
    precision() { this.decimals = Math.max(0, Math.min(6, Math.ceil(2.5 + Math.log10(Math.max(1e-6, this.scale()))))); }
    scale() { return this.baseScale * scaleOf(this.ctm); }
    n(v) { return num(v, this.decimals); }
    op(text) { this.out.push(text); }
    save() { this.op('q'); this.stack.push([this.ctm, this.clip, Object.assign({}, this.state)]); }
    restore() { this.op('Q'); [this.ctm, this.clip, this.state] = this.stack.pop(); this.precision(); }
    transform(m) {
      if (isIdentity(m)) return;
      this.op([num(m[0], 6), num(m[1], 6), num(m[2], 6), num(m[3], 6), num(m[4], 5), num(m[5], 5)].join(' ') + ' cm');
      this.ctm = multiply(this.ctm, m);
      this.precision();
    }
    /** Notes that something was painted in `box` (units of the current transform), `pad` = half the width of a stroke. */
    painted(box, pad, isText) {
      if (!box) return;
      const place = b => intersect(this.clip, mapBox(this.ctm, b));
      if (!isText) this.shape = union(this.shape, place(box));
      this.box = union(this.box, place(pad ? { x1: box.x1 - pad, y1: box.y1 - pad, x2: box.x2 + pad, y2: box.y2 + pad } : box));
    }
    use(kind, name, ref) { this.resources[kind].set(name, ref); return name; }
    set(key, value, text) { if (this.state[key] !== value) { this.state[key] = value; this.op(text); } }
    alpha(fill, stroke) {
      const key = num(fill, 3) + '/' + num(stroke, 3);
      if (this.state.alpha === key) return;
      if (fill < 1 || stroke < 1) this.clear = true;
      this.state.alpha = key;
      const g = this.pdf.graphicsState(key, fill, stroke);
      this.op('/' + this.use('ExtGState', g.name, g.ref) + ' gs');
    }
    fillColour(paint) {
      if (paint.pattern) { this.set('fill', paint.pattern.name, '/Pattern cs/' + this.use('Pattern', paint.pattern.name, paint.pattern.ref) + ' scn'); return; }
      const c = rgb(paint.colour);
      this.set('fill', c, c + ' rg');
    }
    strokeColour(paint) {
      if (paint.pattern) { this.set('stroke', paint.pattern.name, '/Pattern CS/' + this.use('Pattern', paint.pattern.name, paint.pattern.ref) + ' SCN'); return; }
      const c = rgb(paint.colour);
      this.set('stroke', c, c + ' RG');
    }
    path(segments) {
      const n = v => this.n(v);
      let line = '';
      for (const s of segments) {
        if (s[0] === 'M') line += n(s[1]) + ' ' + n(s[2]) + ' m ';
        else if (s[0] === 'L') line += n(s[1]) + ' ' + n(s[2]) + ' l ';
        else if (s[0] === 'C') line += n(s[1]) + ' ' + n(s[2]) + ' ' + n(s[3]) + ' ' + n(s[4]) + ' ' + n(s[5]) + ' ' + n(s[6]) + ' c ';
        else line += 'h ';
      }
      return line;
    }
    clipTo(segments, evenOdd) {
      this.op(this.path(segments) + (evenOdd ? 'W* n' : 'W n'));
      const box = pathBox(segments) || { x1: 0, y1: 0, x2: 0, y2: 0 };
      this.clip = intersect(this.clip, mapBox(this.ctm, box));
    }
    /** A new stream in the units that hold here now. */
    child(mono) { return new Canvas(this.pdf, this.scale(), mono === undefined ? this.mono : mono, this.outlines); }
    /** Draws a form; its content says its own transparency, but some viewers (PDFium) also apply the one that holds here: it is always said. */
    form(form, opacity) {
      this.alpha(opacity === undefined ? 1 : opacity, opacity === undefined ? 1 : opacity);
      this.op('/' + this.use('XObject', form.name, form.ref) + ' Do');
      if (form.clear) this.clear = true;
      this.painted(form.box, 0, true);
      this.painted(form.shape, 0);
    }
    resourceText() {
      return '<<' + Object.keys(this.resources).filter(k => this.resources[k].size)
        .map(k => '/' + k + '<<' + Array.from(this.resources[k], ([name, ref]) => '/' + name + ' ' + ref + ' 0 R').join('') + '>>').join('') + '>>';
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // SVG -> drawing operations
  // ------------------------------------------------------------------------------------------------------------

  const INHERITED = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'fill-rule', 'clip-rule', 'fill-opacity',
    'stroke-opacity', 'color', 'visibility', 'paint-order', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor'];
  const OWN = ['opacity', 'display', 'clip-path', 'mask', 'filter', 'stop-color', 'stop-opacity', 'marker-start', 'marker-mid', 'marker-end', 'marker', 'mix-blend-mode', 'overflow', 'transform-origin', 'transform-box'];
  const STYLE_NAMES = new Set(INHERITED.concat(OWN));
  const ROOT_STYLE = {
    fill: '#000000', stroke: 'none', 'stroke-width': '1', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '4', 'stroke-dasharray': 'none', 'stroke-dashoffset': '0', 'fill-rule': 'nonzero',
    'clip-rule': 'nonzero', 'fill-opacity': '1', 'stroke-opacity': '1', color: '#000000', visibility: 'visible', 'paint-order': 'normal', 'font-family': 'sans-serif', 'font-size': '16', 'font-weight': '400',
    'font-style': 'normal', 'letter-spacing': '0', 'text-anchor': 'start',
  };
  const SKIPPED = new Set(['defs', 'title', 'desc', 'metadata', 'dtstyle', 'linearGradient', 'radialGradient', 'clipPath', 'symbol', 'filter', 'mask', 'pattern', 'marker', 'script', 'style']);

  /** The values of one element: what it inherits, its attributes, the rules of the picture's style sheet, its own style text. */
  function styleOf(node, parent, scope) {
    const style = Object.assign({}, parent);
    for (const name of OWN) delete style[name];
    const set = (name, value) => {
      if (!STYLE_NAMES.has(name)) return;
      const v = String(value).replace(/\s*!important\s*$/, '').trim();
      if (v === 'inherit') { if (parent[name] !== undefined) style[name] = parent[name]; } else if (v !== '') style[name] = v;
    };
    for (const a of Array.from(node.attributes)) set(a.name, a.value);
    if (scope.rules) for (const rule of scope.rules) if (rule.matches(node)) for (const [name, value] of rule.declarations) set(name, value);
    const own = node.getAttribute('data-dt-style');
    if (own) for (const [name, value] of declarations(own)) set(name, value);
    return style;
  }

  function declarations(text) {
    return text.split(';').map(d => { const i = d.indexOf(':'); return i < 0 ? null : [d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()]; }).filter(Boolean);
  }

  /** The style sheet of an SVG picture: drawing programs write `.cls-1{fill:#fff}`; anything more than classes, names and ids is left to the browser. */
  function parseRules(css) {
    const rules = [];
    const text = css.replace(/\/\*[\s\S]*?\*\/|<!--|-->|@charset[^;]*;/g, '').trim();
    if (/@/.test(text)) throw new Unsupported('style sheet');
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
        const s = /^(\*|[a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(selector);
        if (!s) throw new Unsupported('selector ' + selector);
        const marks = s[2].match(/[.#][\w-]+/g) || [];
        const weight = marks.reduce((w, k) => w + (k[0] === '#' ? 100 : 10), s[1] && s[1] !== '*' ? 1 : 0);
        rules.push({
          weight, declarations: declarations(m[2]),
          matches: node => (!s[1] || s[1] === '*' || node.localName === s[1])
            && marks.every(k => (k[0] === '#' ? node.getAttribute('id') === k.slice(1) : (' ' + (node.getAttribute('class') || '') + ' ').indexOf(' ' + k.slice(1) + ' ') >= 0)),
        });
      }
    }
    return rules.sort((a, b) => a.weight - b.weight); // stable: later rules of the same weight win
  }

  const UNITS = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

  /** A length in user units; `whole` = what 100 % means. */
  function length(value, whole, fallback) {
    if (value === null || value === undefined || value === '') return fallback === undefined ? 0 : fallback;
    const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(value);
    if (!m) return fallback === undefined ? 0 : fallback;
    if (m[2] === '%') return Number(m[1]) / 100 * whole;
    const unit = UNITS[m[2].toLowerCase()];
    if (unit === undefined) throw new Unsupported('unit ' + m[2]);
    return Number(m[1]) * unit;
  }

  function hrefOf(node) { return node.getAttribute('href') || node.getAttributeNS(XLINK_NS, 'href') || ''; }

  function refOf(value) { const m = /^url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(String(value || '')); return m ? m[1] : null; }

  /** preserveAspectRatio: where a picture of vw x vh goes in a box. Returns { m, clip } (clip = a part is cut off). */
  function fitBox(preserve, vw, vh, x, y, w, h) {
    const text = String(preserve || 'xMidYMid meet').trim();
    if (/^none/.test(text)) return { m: [w / vw, 0, 0, h / vh, x, y], slice: false };
    const slice = /slice/.test(text);
    const s = slice ? Math.max(w / vw, h / vh) : Math.min(w / vw, h / vh);
    const ax = /xMin/.test(text) ? 0 : (/xMax/.test(text) ? 1 : 0.5);
    const ay = /YMin/.test(text) ? 0 : (/YMax/.test(text) ? 1 : 0.5);
    return { m: [s, 0, 0, s, x + (w - vw * s) * ax, y + (h - vh * s) * ay], slice };
  }

  function viewBoxOf(node) {
    const v = (node.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    return v.length === 4 && v.every(Number.isFinite) && v[2] > 0 && v[3] > 0 ? v : null;
  }

  class Drawing {
    /** @param {Element} root the svg; `scope` = { byId, rules, view: [w, h] } */
    constructor(pdf, root) {
      this.pdf = pdf;
      this.root = root;
      this.byId = new Map();
      for (const n of root.querySelectorAll('[id]')) if (!this.byId.has(n.getAttribute('id'))) this.byId.set(n.getAttribute('id'), n);
      const sheets = Array.from(root.getElementsByTagName('*')).filter(n => n.localName === 'dtstyle');
      this.rules = sheets.length ? parseRules(sheets.map(n => n.textContent).join('\n')) : null;
      this.view = [0, 0];
      this.depth = 0;
      this.probes = null;
    }

    /** The geometry of a basic shape or path as segments, or null for another element. */
    geometry(node) {
      const [vw, vh] = this.view;
      const x = (name, fallback) => length(node.getAttribute(name), vw, fallback);
      const y = (name, fallback) => length(node.getAttribute(name), vh, fallback);
      const r = name => length(node.getAttribute(name), Math.hypot(vw, vh) / Math.SQRT2);
      const points = close => {
        const v = (node.getAttribute('points') || '').match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) || [];
        const out = [];
        for (let i = 0; i + 1 < v.length; i += 2) out.push([i ? 'L' : 'M', Number(v[i]), Number(v[i + 1])]);
        if (close && out.length) out.push(['Z']);
        return out;
      };
      switch (node.localName) {
        case 'path': return parsePath(node.getAttribute('d'));
        case 'rect': {
          const hasX = node.hasAttribute('rx') && node.getAttribute('rx') !== 'auto';
          const hasY = node.hasAttribute('ry') && node.getAttribute('ry') !== 'auto';
          const rx = hasX ? x('rx') : (hasY ? y('ry') : 0);
          return rectPath(x('x'), y('y'), x('width'), y('height'), rx, hasY ? y('ry') : rx);
        }
        case 'circle': return ellipsePath(x('cx'), y('cy'), r('r'), r('r'));
        case 'ellipse': return ellipsePath(x('cx'), y('cy'), x('rx'), y('ry'));
        case 'line': return [['M', x('x1'), y('y1')], ['L', x('x2'), y('y2')]];
        case 'polygon': return points(true);
        case 'polyline': return points(false);
        default: return null;
      }
    }

    /** A fill or stroke -> { colour | pattern, alpha } or null for none. */
    paint(canvas, value, opacity, style, segments) {
      const text = String(value || 'none').trim();
      if (text === 'none' || text === 'transparent') return null;
      const alpha = Math.max(0, Math.min(1, /%$/.test(opacity) ? parseFloat(opacity) / 100 : Number(opacity)));
      if (!(alpha > 0)) return null;
      if (canvas.mono) return { colour: canvas.mono, alpha };
      const id = refOf(text);
      if (id !== null) {
        const node = this.byId.get(id);
        if (!node || !/^(linear|radial)Gradient$/.test(node.localName)) {
          if (node) throw new Unsupported('paint ' + node.localName);
          const fallback = text.replace(/^url\([^)]*\)\s*/, '');
          return fallback ? this.paint(canvas, fallback, opacity, style, segments) : null;
        }
        return this.gradient(canvas, node, alpha, style, segments);
      }
      const colour = parseColour(/^currentcolor$/i.test(text) ? style.color : text);
      return colour ? { colour, alpha: alpha * colour.a } : { colour: { r: 0, g: 0, b: 0, a: 1 }, alpha };
    }

    gradient(canvas, node, alpha, style, segments) {
      // attributes and stops can come from another gradient (href)
      const chain = [node];
      for (let n = node, i = 0; hrefOf(n) && i < 8; i++) { n = this.byId.get(hrefOf(n).slice(1)); if (!n || chain.includes(n)) break; chain.push(n); }
      const attr = (name, fallback) => { const from = chain.find(n => n.localName === node.localName && n.hasAttribute(name)) || (/^gradient|^spread/.test(name) ? chain.find(n => n.hasAttribute(name)) : null); return from ? from.getAttribute(name) : fallback; };
      if (!/^pad$/.test(attr('spreadMethod', 'pad'))) throw new Unsupported('spreadMethod');
      const source = chain.find(n => Array.from(n.children).some(c => c.localName === 'stop'));
      if (!source) return null;
      let last = 0;
      const stops = Array.from(source.children).filter(c => c.localName === 'stop').map(s => {
        const own = styleOf(s, style, this);
        const c = parseColour(/^currentcolor$/i.test(own['stop-color'] || '') ? own.color : (own['stop-color'] || '#000000')) || { r: 0, g: 0, b: 0, a: 1 };
        last = Math.max(last, Math.min(1, length(s.getAttribute('offset'), 1)));
        return { offset: last, colour: c, alpha: c.a * (own['stop-opacity'] === undefined ? 1 : Number(own['stop-opacity'])) };
      });
      if (stops.some(s => Math.abs(s.alpha - stops[0].alpha) > 0.002)) throw new Unsupported('fading gradient');
      const opacity = alpha * stops[0].alpha;
      if (stops.length === 1 || stops.every(s => s.offset === stops[0].offset)) return { colour: stops[stops.length - 1].colour, alpha: opacity };
      const inBox = attr('gradientUnits', 'objectBoundingBox') !== 'userSpaceOnUse';
      let m = parseTransform(attr('gradientTransform', ''));
      if (inBox) {
        const b = pathBox(segments);
        if (!b || b.x2 - b.x1 <= 0 || b.y2 - b.y1 <= 0) return null;
        m = multiply([b.x2 - b.x1, 0, 0, b.y2 - b.y1, b.x1, b.y1], m);
      }
      const [vw, vh] = inBox ? [1, 1] : this.view;
      const at = (name, whole, fallback) => length(attr(name, fallback), whole);
      let coords;
      let type;
      if (node.localName === 'linearGradient') {
        type = 2;
        coords = [at('x1', vw, '0%'), at('y1', vh, '0%'), at('x2', vw, '100%'), at('y2', vh, '0%')];
        if (coords[0] === coords[2] && coords[1] === coords[3]) return { colour: stops[stops.length - 1].colour, alpha: opacity };
      } else {
        type = 3;
        const whole = inBox ? 1 : Math.hypot(vw, vh) / Math.SQRT2;
        const cx = at('cx', vw, '50%');
        const cy = at('cy', vh, '50%');
        const r = at('r', whole, '50%');
        coords = [attr('fx', null) === null ? cx : at('fx', vw), attr('fy', null) === null ? cy : at('fy', vh), at('fr', whole, '0%'), cx, cy, r];
        if (!(r > 0)) return { colour: stops[stops.length - 1].colour, alpha: opacity };
      }
      return { pattern: this.pdf.gradient(type, coords, stops, multiply(canvas.ctm, m)), alpha: opacity };
    }

    /** The clip path of an element as segments in its coordinates. */
    clipPath(id, box) {
      const node = this.byId.get(id);
      if (!node || node.localName !== 'clipPath') return null;
      const children = Array.from(node.children).filter(c => !SKIPPED.has(c.localName));
      if (children.length !== 1 || node.hasAttribute('clip-path')) throw new Unsupported('clip path');
      const child = children[0];
      const style = styleOf(child, styleOf(node, ROOT_STYLE, this), this);
      const segments = this.geometry(child);
      if (!segments || style['clip-path']) throw new Unsupported('clip path');
      let m = parseTransform(node.getAttribute('transform'));
      if (node.getAttribute('clipPathUnits') === 'objectBoundingBox') {
        const b = box();
        if (!b) throw new Unsupported('clip path');
        m = multiply(m, [b.x2 - b.x1, 0, 0, b.y2 - b.y1, b.x1, b.y1]);
      }
      return { segments: mapPath(segments, multiply(m, parseTransform(child.getAttribute('transform')))), evenOdd: style['clip-rule'] === 'evenodd' };
    }

    /** Draws the children of a node. */
    async children(canvas, node, style) { for (const child of Array.from(node.children)) await this.node(canvas, child, style); }

    async node(canvas, node, parentStyle) {
      if (node.namespaceURI !== SVG_NS || SKIPPED.has(node.localName)) return;
      const style = styleOf(node, parentStyle, this);
      if (style.display === 'none') return;
      if ((style.mask && style.mask !== 'none') || (style['mix-blend-mode'] && style['mix-blend-mode'] !== 'normal') || ['marker', 'marker-start', 'marker-mid', 'marker-end'].some(k => style[k] && style[k] !== 'none')
        || style['transform-origin'] || style['transform-box']) throw new Unsupported('mask, blend or marker');
      const opacity = style.opacity === undefined ? 1 : Math.max(0, Math.min(1, /%$/.test(style.opacity) ? parseFloat(style.opacity) / 100 : Number(style.opacity)));
      if (!(opacity > 0)) return;
      const m = parseTransform(node.getAttribute('transform'));
      if (scaleOf(m) === 0) return;
      const clipId = refOf(style['clip-path']);
      if (style['clip-path'] && style['clip-path'] !== 'none' && clipId === null) throw new Unsupported('clip path');
      const filterId = refOf(style.filter);
      if (style.filter && style.filter !== 'none' && filterId === null) throw new Unsupported('filter');
      const wrap = !isIdentity(m) || clipId !== null;
      if (wrap) canvas.save();
      canvas.transform(m);
      if (clipId !== null) {
        const clip = this.clipPath(clipId, () => pathBox(this.geometry(node) || []));
        if (clip) canvas.clipTo(clip.segments, clip.evenOdd);
      }
      const filter = filterId === null ? null : this.byId.get(filterId);
      const drop = filter && filter.children.length === 1 && filter.children[0].localName === 'feDropShadow' ? filter.children[0] : null;
      if (filter && !drop && node.localName !== 'image') throw new Unsupported('filter');
      const inside = async target => {
        if (drop) await this.withShadow(target, node, style, drop);
        else await this.content(target, node, style, filter);
      };
      if (opacity < 1) {
        // the element as a whole gets lighter: its parts must not shine through each other
        const group = canvas.child();
        await inside(group);
        const form = await this.pdf.form(group, true);
        if (form) canvas.form(form, opacity);
      } else await inside(canvas);
      if (wrap) canvas.restore();
    }

    async content(canvas, node, style, filter) {
      const name = node.localName;
      if (name === 'g' || name === 'a') { await this.children(canvas, node, style); return; }
      if (name === 'use') { await this.useElement(canvas, node, style); return; }
      if (name === 'svg') { await this.viewport(canvas, node, style, length(node.getAttribute('x'), this.view[0]), length(node.getAttribute('y'), this.view[1]), node); return; }
      if (style.visibility === 'hidden' || style.visibility === 'collapse') return;
      if (name === 'text') { await this.text(canvas, node, style); return; }
      if (name === 'image') { await this.image(canvas, node, filter); return; }
      const segments = this.geometry(node);
      if (!segments) throw new Unsupported(name);
      this.shape(canvas, segments, style);
    }

    async useElement(canvas, node, style) {
      const target = this.byId.get(hrefOf(node).replace(/^#/, ''));
      if (!target) { if (hrefOf(node) && hrefOf(node)[0] !== '#') throw new Unsupported('use'); return; }
      if (++this.depth > 12) throw new Unsupported('use');
      const x = length(node.getAttribute('x'), this.view[0]);
      const y = length(node.getAttribute('y'), this.view[1]);
      if (target.localName === 'symbol' || target.localName === 'svg') await this.viewport(canvas, target, styleOf(target, style, this), x, y, node);
      else {
        canvas.save();
        canvas.transform([1, 0, 0, 1, x, y]);
        await this.node(canvas, target, style);
        canvas.restore();
      }
      this.depth--;
    }

    /** A nested svg or a symbol: its own view box, cut at its edge. `sizes` = the element with width and height. */
    async viewport(canvas, node, style, x, y, sizes) {
      const w = length(sizes.getAttribute('width'), this.view[0], this.view[0]);
      const h = length(sizes.getAttribute('height'), this.view[1], this.view[1]);
      if (!(w > 0) || !(h > 0)) return;
      const before = this.view;
      const vb = viewBoxOf(node);
      canvas.save();
      if (style.overflow !== 'visible') canvas.clipTo(rectPath(x, y, w, h));
      canvas.transform(vb ? multiply(fitBox(node.getAttribute('preserveAspectRatio'), vb[2], vb[3], x, y, w, h).m, [1, 0, 0, 1, -vb[0], -vb[1]]) : [1, 0, 0, 1, x, y]);
      this.view = vb ? [vb[2], vb[3]] : [w, h];
      await this.children(canvas, node, style);
      this.view = before;
      canvas.restore();
    }

    shape(canvas, segments, style) {
      if (!segments.length) return;
      const width = length(style['stroke-width'], this.view[0]);
      const fill = this.paint(canvas, style.fill, style['fill-opacity'], style, segments);
      const stroke = width > 0 ? this.paint(canvas, style.stroke, style['stroke-opacity'], style, segments) : null;
      if (!fill && !stroke) return;
      canvas.painted(pathBox(segments), stroke ? width / 2 : 0);
      const path = canvas.path(segments);
      const star = style['fill-rule'] === 'evenodd' ? '*' : '';
      if (fill) canvas.fillColour(fill);
      if (stroke) { canvas.strokeColour(stroke); this.strokeStyle(canvas, style, width); }
      const strokeFirst = /^\s*stroke/.test(style['paint-order']);
      if (fill && stroke && !strokeFirst && fill.alpha === 1 && stroke.alpha === 1) { canvas.alpha(1, 1); canvas.op(path + 'B' + star); return; }
      canvas.alpha(fill ? fill.alpha : 1, stroke ? stroke.alpha : 1);
      const ops = [fill ? path + 'f' + star : null, stroke ? path + 'S' : null];
      if (strokeFirst) ops.reverse();
      ops.filter(Boolean).forEach(o => canvas.op(o));
    }

    strokeStyle(canvas, style, width) {
      const cap = { round: 1, square: 2 }[style['stroke-linecap']] || 0;
      const join = { round: 1, bevel: 2 }[style['stroke-linejoin']] || 0;
      const miter = Math.max(1, Number(style['stroke-miterlimit']) || 4);
      let dash = '[]0';
      if (style['stroke-dasharray'] !== 'none') {
        const parts = style['stroke-dasharray'].split(/[\s,]+/).filter(Boolean).map(v => length(v, this.view[0]));
        if (parts.some(v => v > 0) && parts.every(v => v >= 0)) dash = '[' + parts.map(v => canvas.n(v)).join(' ') + ']' + canvas.n(length(style['stroke-dashoffset'], this.view[0]));
      }
      const w = num(width, Math.min(6, canvas.decimals + 1));
      canvas.set('width', w, w + ' w');
      canvas.set('cap', cap, cap + ' J');
      canvas.set('join', join, join + ' j');
      canvas.set('miter', miter, num(miter, 3) + ' M');
      canvas.set('dash', dash, dash + ' d');
    }

    // ---------------------------------------------------------------------------------------------- shadows and rasterised pieces

    /** feDropShadow: a hard shadow is the element once more in one colour (vectors), a soft one a picture of its outline; the element itself stays what it is. */
    async withShadow(canvas, node, style, drop) {
      const colour = parseColour(drop.getAttribute('flood-color') || '#000000') || { r: 0, g: 0, b: 0, a: 1 };
      const opacity = Math.min(1, Number(drop.getAttribute('flood-opacity') === null ? 1 : drop.getAttribute('flood-opacity')) * colour.a);
      const dx = Number(drop.getAttribute('dx')) || 0;
      const dy = Number(drop.getAttribute('dy')) || 0;
      const sigma = Number(drop.getAttribute('stdDeviation')) || 0;
      const own = canvas.child();
      await this.content(own, node, style, null);
      const form = await this.pdf.form(own, false);
      if (!form) return;
      if (opacity > 0 && !(sigma > 0)) {
        const copy = canvas.child({ r: colour.r, g: colour.g, b: colour.b, a: 1 });
        await this.content(copy, node, style, null);
        const shadow = await this.pdf.form(copy, true);
        canvas.save();
        canvas.transform([1, 0, 0, 1, dx, dy]);
        canvas.form(shadow, opacity);
        canvas.restore();
      } else if (opacity > 0) {
        const margin = 3 * sigma;
        const b = own.box;
        const box = { x1: b.x1 - margin, y1: b.y1 - margin, x2: b.x2 + margin, y2: b.y2 + margin };
        // four pixels per standard deviation say everything about a blurred edge
        const dpi = Math.max(72, Math.min(RASTER_DPI, 4 * 72 / (sigma * canvas.scale())));
        const clone = node.cloneNode(true);
        for (const name of ['transform', 'opacity', 'filter', 'clip-path']) clone.removeAttribute(name);
        const picture = await this.raster(canvas, [clone], box, { dpi, blur: sigma });
        const image = await this.pdf.stencil(picture, colour);
        canvas.save();
        canvas.alpha(opacity, opacity);
        canvas.transform([box.x2 - box.x1, 0, 0, -(box.y2 - box.y1), box.x1 + dx, box.y2 + dy]);
        canvas.op('/' + canvas.use('XObject', image.name, image.ref) + ' Do');
        canvas.painted({ x1: 0, y1: 0, x2: 1, y2: 1 }, 0);
        canvas.restore();
      }
      canvas.form(form);
    }

    /** Lets the browser draw nodes: `box` in their coordinates -> canvas at `dpi` of the finished page. */
    async raster(canvas, nodes, box, options) {
      const w = box.x2 - box.x1;
      const h = box.y2 - box.y1;
      let perUnit = canvas.scale() / 72 * (options.dpi || RASTER_DPI);
      perUnit *= Math.min(1, Math.sqrt(MAX_RASTER_PIXELS / Math.max(1, w * h * perUnit * perUnit)), 8192 / Math.max(1, w * perUnit), 8192 / Math.max(1, h * perUnit));
      const pw = Math.max(1, Math.ceil(w * perUnit));
      const ph = Math.max(1, Math.ceil(h * perUnit));
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', [box.x1, box.y1, w, h].join(' '));
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('width', String(pw));
      svg.setAttribute('height', String(ph));
      let parent = svg;
      if (options.blur) {
        const filter = document.createElementNS(SVG_NS, 'filter');
        for (const [k, v] of [['id', 'dtpdf-blur'], ['filterUnits', 'userSpaceOnUse'], ['x', box.x1], ['y', box.y1], ['width', w], ['height', h]]) filter.setAttribute(k, String(v));
        const blur = document.createElementNS(SVG_NS, 'feGaussianBlur');
        blur.setAttribute('in', 'SourceAlpha');
        blur.setAttribute('stdDeviation', String(options.blur));
        filter.appendChild(blur);
        svg.appendChild(filter);
        parent = document.createElementNS(SVG_NS, 'g');
        parent.setAttribute('filter', 'url(#dtpdf-blur)');
        svg.appendChild(parent);
      }
      for (const n of nodes) parent.appendChild(n);
      // a picture that is an image element of its own knows no file outside of itself: pictures and fonts go in as data
      for (const image of Array.from(svg.querySelectorAll('image'))) {
        const url = hrefOf(image);
        if (!url || /^data:/i.test(url)) continue;
        try { const f = await fetchFile(url); image.setAttribute('href', await toDataUrl(f.bytes, isSvg(f) ? 'image/svg+xml' : f.type)); } catch (e) { image.remove(); }
      }
      const css = await this.pdf.fontCss(svg);
      if (css) { const s = document.createElementNS(SVG_NS, 'style'); s.textContent = css; svg.insertBefore(s, svg.firstChild); }
      const text = new XMLSerializer().serializeToString(svg);
      const img = await withBlobUrl(text, 'image/svg+xml;charset=utf-8', async url => { const i = await loadImage(url); if (i.decode) { try { await i.decode(); } catch (e) { /* loaded is enough */ } } return i; });
      const result = canvasOf(pw, ph);
      result.getContext('2d').drawImage(img, 0, 0, pw, ph);
      return result;
    }

    /** Draws a bitmap object into a box (units of the canvas). */
    bitmap(canvas, image, x, y, w, h, orientation) {
      canvas.save();
      canvas.alpha(1, 1);
      canvas.transform(multiply([w, 0, 0, -h, x, y + h], ORIENTATION[orientation] || IDENTITY));
      canvas.op('/' + canvas.use('XObject', image.name, image.ref) + ' Do');
      if (image.clear) canvas.clear = true;
      canvas.painted({ x1: 0, y1: 0, x2: 1, y2: 1 }, 0);
      canvas.restore();
    }

    // ---------------------------------------------------------------------------------------------- pictures

    async image(canvas, node, filter) {
      const url = hrefOf(node);
      const x = length(node.getAttribute('x'), this.view[0]);
      const y = length(node.getAttribute('y'), this.view[1]);
      const w = length(node.getAttribute('width'), this.view[0]);
      const h = length(node.getAttribute('height'), this.view[1]);
      if (!url || !(w > 0) || !(h > 0)) return;
      if (filter) {
        // the colours of the filter are calculated by the browser; the clip path around the picture stays a path
        const blur = Math.max(0, ...Array.from(filter.children).filter(f => f.localName === 'feGaussianBlur').map(f => Number(f.getAttribute('stdDeviation')) || 0));
        let box = { x1: x - 3 * blur, y1: y - 3 * blur, x2: x + w + 3 * blur, y2: y + h + 3 * blur };
        if (canvas.clip) {
          const [a, b, c, d, e, f] = canvas.ctm;
          const det = a * d - b * c;
          box = intersect(box, mapBox([d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det], canvas.clip));
        }
        if (box.x2 - box.x1 <= 0 || box.y2 - box.y1 <= 0) return;
        const copy = node.cloneNode(true);
        copy.removeAttribute('clip-path');
        const picture = await this.raster(canvas, [filter.cloneNode(true), copy], box, {});
        const image = canvas.mono ? await this.pdf.stencil(picture, canvas.mono) : await this.pdf.pixels(picture);
        this.bitmap(canvas, image, box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
        return;
      }
      let file;
      try { file = await fetchFile(url); } catch (e) { return; } // the engine leaves out a picture that cannot be read
      const preserve = node.getAttribute('preserveAspectRatio');
      if (isSvg(file)) {
        const natural = await this.pdf.svgPicture(url, file);
        if (!natural) return;
        let rule = preserve;
        if (!/^\s*none/.test(preserve || '') && await picturesFitThemselves()) rule = natural.viewBox ? natural.root.getAttribute('preserveAspectRatio') : 'none';
        const fit = fitBox(rule, natural.width, natural.height, x, y, w, h);
        canvas.save();
        if (fit.slice) canvas.clipTo(rectPath(x, y, w, h));
        const form = await this.pdf.svgForm(natural, canvas.scale() * scaleOf(fit.m), canvas.mono);
        if (form) { canvas.transform(fit.m); canvas.form(form); } else {
          const img = await withBlobUrl(file.bytes, 'image/svg+xml', loadImage);
          const s = canvas.scale() * scaleOf(fit.m) / 72 * RASTER_DPI;
          const limit = Math.min(1, Math.sqrt(MAX_RASTER_PIXELS / Math.max(1, natural.width * natural.height * s * s)));
          const picture = canvasOf(natural.width * s * limit, natural.height * s * limit);
          picture.getContext('2d').drawImage(img, 0, 0, picture.width, picture.height);
          canvas.transform(fit.m);
          this.bitmap(canvas, canvas.mono ? await this.pdf.stencil(picture, canvas.mono) : await this.pdf.pixels(picture), 0, 0, natural.width, natural.height);
        }
        canvas.restore();
        return;
      }
      const picture = await this.pdf.picture(url, file, (iw, ih) => canvas.scale() * scaleOf(fitBox(preserve, iw, ih, x, y, w, h).m), canvas.mono);
      if (!picture) return;
      const fit = fitBox(preserve, picture.width, picture.height, x, y, w, h);
      canvas.save();
      if (fit.slice) canvas.clipTo(rectPath(x, y, w, h));
      canvas.transform(fit.m);
      this.bitmap(canvas, picture.image, 0, 0, picture.width, picture.height, picture.orientation);
      canvas.restore();
    }

    // ---------------------------------------------------------------------------------------------- text

    /** The copy of a text that the browser lays out (large, so that nothing is rounded to pixels). Made for all texts of the drawing at once. */
    probe(node) {
      if (!this.probes) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        const vb = viewBoxOf(this.root) || [0, 0, 100, 100];
        const perUnit = 8 * (/px$/.test(this.root.getAttribute('width') || '') ? PT_PER_PX : PT_PER_MM);
        svg.setAttribute('viewBox', vb.join(' '));
        svg.setAttribute('width', String(vb[2] * perUnit));
        svg.setAttribute('height', String(vb[3] * perUnit));
        svg.setAttribute('aria-hidden', 'true');
        for (const [k, v] of [['position', 'fixed'], ['left', '-100000px'], ['top', '0'], ['visibility', 'hidden'], ['pointer-events', 'none']]) svg.style.setProperty(k, v);
        this.probes = new Map();
        for (const text of Array.from(this.root.querySelectorAll('text'))) {
          const g = document.createElementNS(SVG_NS, 'g');
          for (const p of Array.from(text.querySelectorAll('textPath'))) { const path = this.byId.get(hrefOf(p).slice(1)); if (path) { const defs = document.createElementNS(SVG_NS, 'defs'); defs.appendChild(path.cloneNode(true)); g.appendChild(defs); } }
          const copy = text.cloneNode(true);
          for (const name of ['clip-path', 'filter']) copy.removeAttribute(name);
          g.appendChild(copy);
          svg.appendChild(g);
          this.probes.set(text, copy);
        }
        document.body.appendChild(svg);
        this.probeSvg = svg;
      }
      return this.probes.get(node);
    }

    dispose() { if (this.probeSvg) { this.probeSvg.remove(); this.probeSvg = null; } this.probes = null; }

    async text(canvas, node, style) {
      const probe = this.probe(node);
      if (!probe) throw new Unsupported('text');
      const total = probe.getNumberOfChars();
      if (!total) return;
      // the pieces of one style, with the index of their first character
      const runs = [];
      let at = 0;
      const visit = (element, own) => {
        for (const child of Array.from(element.childNodes)) {
          if (child.nodeType === 3) { if (child.data) { runs.push({ text: child.data, start: at, style: own }); at += child.data.length; } }
          else if (child.nodeType === 1) visit(child, styleOf(child, own, this));
        }
      };
      visit(node, style);
      if (at !== total) {
        // white space that the browser joins (no xml:space): only a plain text has it (the line below a barcode)
        if (runs.length !== 1) throw new Unsupported('white space');
        runs[0].text = runs[0].text.replace(/\s+/g, ' ').trim();
        if (runs[0].text.length !== total) throw new Unsupported('white space');
      }
      const missing = [];
      for (const run of runs) await this.textRun(canvas, probe, run, missing);
      if (missing.length) await this.missingText(canvas, node, probe, missing);
    }

    async textRun(canvas, probe, run, missing) {
      const style = run.style;
      const size = length(style['font-size'], 0);
      if (!(size > 0) || run.text.trim() === '') return;
      const spacing = style['letter-spacing'] === 'normal' ? 0 : (/em$/.test(style['letter-spacing']) ? parseFloat(style['letter-spacing']) * size : length(style['letter-spacing'], 0));
      const weight = { normal: 400, bold: 700 }[style['font-weight']] || Number(style['font-weight']) || 400;
      const italic = /italic|oblique/.test(style['font-style']);
      const family = (/^\s*(?:'([^']*)'|"([^"]*)"|([^,]+))/.exec(style['font-family']) || []).slice(1).find(Boolean) || '';
      const font = await this.pdf.font(family.trim(), weight, italic, size * canvas.scale() * 4 / 3);
      const text = run.text;
      const absent = new Array(text.length).fill(!font);
      // what the font does not have, the browser takes from a font of the system (an emoji, a letter of another script)
      let i = 0;
      for (const ch of text) {
        const next = text.slice(i + ch.length, i + ch.length + 2);
        const gone = !font || COMPLEX_SCRIPT.test(ch) || next[0] === '\ufe0f' || next === '\u20e3' || (!INVISIBLE.test(ch) && !font.kit.hasGlyphForCodePoint(ch.codePointAt(0)));
        absent.fill(gone || (i > 0 && absent[i - 1] && INVISIBLE.test(ch) && !/\s/.test(ch)), i, i + ch.length);
        i += ch.length;
      }
      for (let a = 0; a < text.length; a++) {
        if (!absent[a]) continue;
        let b = a;
        while (b < text.length && absent[b]) b++;
        if (text.slice(a, b).trim() !== '') missing.push({ from: run.start + a, to: run.start + b, text: text.slice(a, b), size });
        a = b;
      }
      const fill = this.paint(canvas, style.fill, style['fill-opacity'], style, []);
      const strokeWidth = length(style['stroke-width'], 0);
      const stroke = strokeWidth > 0 ? this.paint(canvas, style.stroke, style['stroke-opacity'], style, []) : null;
      const glyphs = [];
      for (let a = 0; a < text.length;) {
        if (absent[a]) { a++; continue; }
        let b = a;
        while (b < text.length && !absent[b]) b++;
        this.shapeText(probe, font, text.slice(a, b), run.start + a, size, spacing, glyphs);
        a = b;
      }
      if (!glyphs.length || (!fill && !stroke)) return;
      // the font has no bold or italic face: the browser makes one, with a line around the letters and a slant
      const thicken = font.fakeBold ? size * (size * canvas.scale() / 72 * RASTER_DPI > 36 ? 1 / 32 : 1 / 24) : 0;
      const slant = font.fakeItalic ? 0.25 : 0;
      for (const g of glyphs) {
        const pad = size * 0.6;
        const x = g.x;
        const y = g.y;
        const reach = g.width * size / 1000;
        canvas.painted({ x1: x - pad * 0.3, y1: y - size * 1.1, x2: x + reach + pad * 0.3, y2: y + size * 0.4 }, (stroke ? strokeWidth / 2 : 0) + (g.angle ? size : 0), true);
      }
      const strokeFirst = /^\s*stroke/.test(style['paint-order']);
      const outline = () => {
        canvas.strokeColour(stroke);
        this.strokeStyle(canvas, style, strokeWidth + thicken);
        canvas.alpha(1, stroke.alpha);
        // the outline is drawn as paths: as text it would be found and copied a second time
        for (const g of glyphs) canvas.op(canvas.path(mapPath(this.glyphPath(g.glyph), this.glyphMatrix(g, size, slant, font.upem))) + 'S');
      };
      if (stroke && strokeFirst) outline();
      if (fill && canvas.outlines) {
        canvas.fillColour(fill);
        canvas.alpha(fill.alpha, fill.alpha);
        if (thicken) { canvas.strokeColour(fill); this.strokeStyle(canvas, Object.assign({}, style, { 'stroke-dasharray': 'none' }), thicken); }
        for (const g of glyphs) canvas.op(canvas.path(mapPath(this.glyphPath(g.glyph), this.glyphMatrix(g, size, slant, font.upem))) + (thicken ? 'B' : 'f'));
      } else if (fill) {
        canvas.fillColour(fill);
        canvas.alpha(fill.alpha, fill.alpha);
        if (thicken) { canvas.strokeColour(fill); this.strokeStyle(canvas, Object.assign({}, style, { 'stroke-dasharray': 'none' }), thicken); }
        canvas.set('mode', thicken ? 2 : 0, (thicken ? 2 : 0) + ' Tr');
        this.showText(canvas, font, glyphs, size, spacing, slant);
      }
      if (stroke && !strokeFirst) outline();
    }

    /** Shapes a piece with fontkit (which glyphs) and asks the browser where they stand. */
    shapeText(probe, font, text, start, size, spacing, glyphs) {
      const unit = size / font.upem;
      let shaped = null;
      try {
        const run = font.kit.layout(text, spacing ? { liga: false, clig: false } : {});
        const covered = run.glyphs.reduce((s, g) => s + g.codePoints.length, 0);
        if (covered === Array.from(text).length) shaped = run.glyphs.map((glyph, i) => ({ glyph, codes: glyph.codePoints, position: run.positions[i] }));
      } catch (e) { shaped = null; }
      if (!shaped) shaped = Array.from(text, ch => { const glyph = font.kit.glyphForCodePoint(ch.codePointAt(0)); return { glyph, codes: [ch.codePointAt(0)], position: { xAdvance: glyph.advanceWidth, xOffset: 0, yOffset: 0 } }; });
      let at = start;
      let base = null;
      let pen = 0;
      for (const { glyph, codes, position } of shaped) {
        const chars = String.fromCodePoint(...codes);
        // an accent that is a glyph of its own stands where the font puts it, seen from its letter; everything else where the browser says
        if (codes.length && !(base && /^\p{M}/u.test(chars))) {
          const p = probe.getStartPositionOfChar(at);
          base = { x: p.x, y: p.y, angle: probe.getRotationOfChar(at) || 0 };
          pen = 0;
        }
        at += chars.length;
        const dx = (pen + position.xOffset) * unit;
        const dy = -position.yOffset * unit;
        pen += position.xAdvance;
        if (!base || (chars && INVISIBLE.test(chars) && !/^[\s\u00a0]$/.test(chars))) continue;
        const a = base.angle * Math.PI / 180;
        const n = font.number(glyph, chars);
        glyphs.push({ glyph, n, width: font.width(n), x: base.x + dx * Math.cos(a) - dy * Math.sin(a), y: base.y + dx * Math.sin(a) + dy * Math.cos(a), angle: base.angle });
      }
    }

    glyphPath(glyph) {
      return glyph.path.commands.reduce((out, { command, args: a }) => {
        const last = out.length ? out[out.length - 1] : null;
        if (command === 'moveTo') out.push(['M', a[0], a[1]]);
        else if (command === 'lineTo') out.push(['L', a[0], a[1]]);
        else if (command === 'bezierCurveTo') out.push(['C', ...a]);
        else if (command === 'quadraticCurveTo') { const x = last[last.length - 2]; const y = last[last.length - 1]; out.push(['C', x + 2 / 3 * (a[0] - x), y + 2 / 3 * (a[1] - y), a[2] + 2 / 3 * (a[0] - a[2]), a[3] + 2 / 3 * (a[1] - a[3]), a[2], a[3]]); }
        else out.push(['Z']);
        return out;
      }, []);
    }

    /** Units of the font (y up) -> units of the drawing (y down). */
    glyphMatrix(g, size, slant, upem) {
      const a = g.angle * Math.PI / 180;
      const s = size / upem;
      return multiply([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), g.x, g.y], [s, 0, slant * s, -s, 0, 0]);
    }

    /** Text operators: glyphs that stand on one line in one go, with small corrections where the browser puts a letter elsewhere than the widths of the font say. */
    showText(canvas, font, glyphs, size, spacing, slant) {
      const hex = n => n.toString(16).toUpperCase().padStart(4, '0');
      const entry = font.spaced(Math.round(spacing / size * 10000) / 10);
      const ops = ['BT /' + canvas.use('Font', entry.name, entry.ref) + ' ' + num(size, 5) + ' Tf'];
      for (let i = 0; i < glyphs.length;) {
        const first = glyphs[i];
        const a = first.angle * Math.PI / 180;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        ops.push([num(cos, 6), num(sin, 6), num(slant * cos + sin, 6), num(slant * sin - cos, 6), canvas.n(first.x), canvas.n(first.y)].join(' ') + ' Tm');
        let line = '[<';
        let pen = first.x;
        let j = i;
        while (j < glyphs.length) {
          const g = glyphs[j];
          if (j > i) {
            if (first.angle || g.angle || Math.abs(g.y - first.y) > size * 0.001) break;
            const shift = (pen - g.x) / size * 1000;
            if (Math.abs(shift) > 2) { line += '>' + num(shift, 0) + '<'; pen -= Math.round(shift) * size / 1000; }
          }
          line += hex(g.n);
          pen += (g.width + entry.spacing) * size / 1000;
          j++;
        }
        ops.push(line + '>]TJ');
        i = j;
      }
      canvas.op(ops.join('\n') + ' ET');
    }

    /** Characters that only a font of the system has: the browser draws them (and nothing else of the text) as a picture at their place, invisible letters on it keep them searchable. */
    async missingText(canvas, node, probe, ranges) {
      let box = null;
      for (const r of ranges) for (let i = r.from; i < r.to; i++) { const e = probe.getExtentOfChar(i); if (e.width > 0) box = union(box, { x1: e.x, y1: e.y, x2: e.x + e.width, y2: e.y + e.height }); }
      if (!box) return;
      const pad = (box.y2 - box.y1) * 0.25;
      box = { x1: box.x1 - pad, y1: box.y1 - pad, x2: box.x2 + pad, y2: box.y2 + pad };
      const copy = node.cloneNode(true);
      for (const name of ['transform', 'opacity', 'filter', 'clip-path']) copy.removeAttribute(name);
      let at = 0;
      const split = element => {
        for (const child of Array.from(element.childNodes)) {
          if (child.nodeType === 1) { split(child); continue; }
          if (child.nodeType !== 3) continue;
          const parts = document.createDocumentFragment();
          let from = 0;
          const end = child.data.length;
          while (from < end) {
            const gone = ranges.some(r => at + from >= r.from && at + from < r.to);
            let to = from;
            while (to < end && ranges.some(r => at + to >= r.from && at + to < r.to) === gone) to++;
            const piece = document.createTextNode(child.data.slice(from, to));
            if (gone) parts.appendChild(piece);
            else { const hidden = document.createElementNS(SVG_NS, 'tspan'); hidden.setAttribute('fill', 'none'); hidden.setAttribute('stroke', 'none'); hidden.appendChild(piece); parts.appendChild(hidden); }
            from = to;
          }
          at += end;
          child.replaceWith(parts);
        }
      };
      split(copy);
      const paths = Array.from(node.querySelectorAll('textPath')).map(p => this.byId.get(hrefOf(p).slice(1))).filter(Boolean).map(p => { const defs = document.createElementNS(SVG_NS, 'defs'); defs.appendChild(p.cloneNode(true)); return defs; });
      const picture = await this.raster(canvas, paths.concat(copy), box, { dpi: 2 * RASTER_DPI }); // letters: finer than a photo, the piece is small
      this.bitmap(canvas, canvas.mono ? await this.pdf.stencil(picture, canvas.mono) : await this.pdf.pixels(picture), box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
      if (canvas.outlines) return;
      const font = this.pdf.blankFont();
      canvas.set('mode', 3, '3 Tr');
      for (const { from, text, size } of ranges) {
        const glyphs = [];
        let i = from;
        for (const ch of text) {
          const e = probe.getExtentOfChar(i);
          i += ch.length;
          const last = glyphs[glyphs.length - 1];
          if (!(e.width > 0)) { if (last) last.text += ch; continue; } // a joiner, a colour of an emoji: belongs to the one before
          glyphs.push({ text: ch, reach: Math.round(e.width / size * 1000), x: e.x, y: probe.getStartPositionOfChar(i - ch.length).y, angle: probe.getRotationOfChar(i - ch.length) || 0 });
        }
        for (const g of glyphs) { g.n = font.number({ id: g.reach, path: null, advanceWidth: g.reach }, g.text); g.width = font.width(g.n); }
        if (glyphs.length) this.showText(canvas, font, glyphs, size, 0, 0);
      }
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // The document: what all pages share
  // ------------------------------------------------------------------------------------------------------------

  class PdfDocument {
    constructor(options) {
      this.options = options || {};
      this.file = new PdfFile();
      this.states = new Map();
      this.fonts = new Map();
      this.pictures = new Map();
      this.svgs = new Map();
      this.drawn = new Map();
      this.pages = [];
      this.count = 0;
      this.tree = this.file.reserve();
    }

    name(letter) { return letter + (++this.count); }

    graphicsState(key, fill, stroke) {
      if (!this.states.has(key)) this.states.set(key, { name: this.name('G'), ref: this.file.add('<</Type/ExtGState/ca ' + num(fill, 3) + '/CA ' + num(stroke, 3) + '>>') });
      return this.states.get(key);
    }

    /** A shading as a pattern: `matrix` leads from the gradient to the units of the stream that uses it. */
    gradient(type, coords, stops, matrix) {
      const parts = [];
      const bounds = [];
      const list = stops.slice();
      if (list[0].offset > 0) list.unshift(Object.assign({}, list[0], { offset: 0 }));
      if (list[list.length - 1].offset < 1) list.push(Object.assign({}, list[list.length - 1], { offset: 1 }));
      for (let i = 1; i < list.length; i++) {
        if (list[i].offset - list[i - 1].offset < 1e-6) continue; // a hard edge: the next part starts with the other colour
        if (parts.length) bounds.push(num(list[i - 1].offset, 5));
        parts.push('<</FunctionType 2/Domain[0 1]/C0[' + rgb(list[i - 1].colour) + ']/C1[' + rgb(list[i].colour) + ']/N 1>>');
      }
      const fn = parts.length === 1 ? parts[0] : '<</FunctionType 3/Domain[0 1]/Functions[' + parts.join('') + ']/Bounds[' + bounds.join(' ') + ']/Encode[' + parts.map(() => '0 1').join(' ') + ']>>';
      const body = '<</Type/Pattern/PatternType 2/Matrix[' + matrix.map(v => num(v, 6)).join(' ') + ']/Shading<</ShadingType ' + type + '/ColorSpace/DeviceRGB/Coords[' + coords.map(v => num(v, 5)).join(' ') + ']/Extend[true true]/Function ' + fn + '>>>>';
      if (!this.states.has(body)) this.states.set(body, { name: this.name('P'), ref: this.file.add(body) });
      return this.states.get(body);
    }

    /** Closes a canvas as a form; `group` = it is mixed as a whole (opacity). Nothing painted: null. */
    async form(canvas, group) {
      if (!canvas.box) return null;
      const pad = 1 / canvas.baseScale;
      const b = canvas.box;
      const dict = '/Type/XObject/Subtype/Form/BBox[' + [b.x1 - pad, b.y1 - pad, b.x2 + pad, b.y2 + pad].map(v => num(v, 4)).join(' ') + ']' + (group ? '/Group<</S/Transparency/CS/DeviceRGB>>' : '') + '/Resources' + canvas.resourceText();
      return { name: this.name('X'), ref: await this.file.stream(dict, canvas.out.join('\n')), box: canvas.box, shape: canvas.shape, clear: canvas.clear };
    }

    async font(family, weight, italic, sizePx) {
      const face = pickFace(this.options.fonts, family, weight, italic);
      if (!face) return null;
      let kit;
      try { kit = await this.kit(face.url); } catch (e) { if (e instanceof TypeError || /fontkit/.test(e.message)) throw e; return null; }
      const axes = kit.variationAxes || {};
      const settings = {};
      const inside = (axis, v) => Math.max(axis.min, Math.min(axis.max, v));
      if (axes.wght) settings.wght = inside(axes.wght, Math.max(face.min, Math.min(face.max, weight)));
      if (axes.opsz) settings.opsz = Math.round(inside(axes.opsz, sizePx)); // the browser follows the size by itself
      const varies = Object.keys(settings).length > 0;
      const key = face.url + '|' + JSON.stringify(settings);
      if (!this.fonts.has(key)) {
        const instance = varies ? kit.getVariation(settings) : kit;
        const pdfFont = new PdfFont(face.family + '-' + (settings.wght || face.min) + (face.italic ? 'Italic' : ''), instance);
        this.fonts.set(key, pdfFont);
      }
      return Object.assign(this.fontUse(this.fonts.get(key)), { fakeBold: weight >= 600 && face.max < 600, fakeItalic: italic && !face.italic });
    }

    fontUse(own) {
      const spaced = spacing => {
        if (!own.spacings.has(spacing)) own.spacings.set(spacing, { name: this.name('F'), ref: this.file.reserve(), spacing });
        return own.spacings.get(spacing);
      };
      return { kit: own.kit, upem: own.upem, number: (g, t) => own.number(g, t), width: n => own.width(n), spaced };
    }

    /** A font without a picture of its letters (text that is there to be found, not to be seen). */
    blankFont() {
      if (!this.fonts.has('')) this.fonts.set('', new PdfFont('Unsichtbar', { unitsPerEm: 1000, ascent: 800, descent: -200 }));
      return this.fontUse(this.fonts.get(''));
    }

    async kit(url) {
      const [fontkit, file] = await Promise.all([loadFontkit(), fetchFile(url)]);
      if (!file.kit) file.kit = fontkit.create(file.bytes);
      return file.kit;
    }

    /** The font faces that the texts of a node use, as rules with the file inside (a picture made of an SVG loads nothing). */
    async fontCss(svg) {
      const rules = new Map();
      for (const n of Array.from(svg.querySelectorAll('text, tspan'))) {
        const own = name => { for (let e = n; e && e.getAttribute; e = e.parentNode) if (e.getAttribute(name)) return e.getAttribute(name); return ''; };
        const family = (/^\s*(?:'([^']*)'|"([^"]*)"|([^,]+))/.exec(own('font-family')) || []).slice(1).find(Boolean) || '';
        const face = pickFace(this.options.fonts, family.trim(), Number(own('font-weight')) || 400, /italic/.test(own('font-style')));
        if (!face || rules.has(face.url)) continue;
        try {
          const file = await fetchFile(face.url);
          rules.set(face.url, '@font-face{font-family:\'' + family.trim() + '\';font-weight:' + face.min + ' ' + face.max + ';font-style:' + (face.italic ? 'italic' : 'normal') + ';src:url("' + await toDataUrl(file.bytes, 'font/ttf') + '")}');
        } catch (e) { /* the fallback font, as in the engine */ }
      }
      return Array.from(rules.values()).join('\n');
    }

    /** A bitmap -> image object. Transparency becomes a soft mask; what is large and full of colours (a photo) becomes a JPEG. */
    async pixels(canvas) {
      const { width, height } = canvas;
      const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
      const colour = new Uint8Array(width * height * 3);
      const alpha = new Uint8Array(width * height);
      let clear = false;
      for (let i = 0, c = 0, a = 0; i < data.length; i += 4) {
        colour[c++] = data[i]; colour[c++] = data[i + 1]; colour[c++] = data[i + 2];
        alpha[a++] = data[i + 3];
        if (data[i + 3] !== 255) clear = true;
      }
      const mask = clear ? await this.mask(alpha, width, height) : 0;
      const head = '/Type/XObject/Subtype/Image/Width ' + width + '/Height ' + height + '/BitsPerComponent 8/Interpolate true' + (mask ? '/SMask ' + mask + ' 0 R' : '');
      const packed = await deflate(predict(colour, width, height, 3));
      if (packed && packed.length > 600000) {
        const flat = canvasOf(width, height);
        const context = flat.getContext('2d');
        const opaque = new ImageData(width, height);
        for (let i = 0, c = 0; i < data.length; i += 4) { opaque.data[i] = colour[c++]; opaque.data[i + 1] = colour[c++]; opaque.data[i + 2] = colour[c++]; opaque.data[i + 3] = 255; }
        context.putImageData(opaque, 0, 0);
        const blob = await new Promise(resolve => flat.toBlob(resolve, 'image/jpeg', 0.93));
        if (blob && blob.size < packed.length * 0.7) {
          return { name: this.name('I'), ref: await this.file.stream(head + '/ColorSpace/DeviceRGB/Filter/DCTDecode', new Uint8Array(await blob.arrayBuffer()), true), clear };
        }
      }
      const ref = packed
        ? await this.file.stream(head + '/ColorSpace/DeviceRGB/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 3/Columns ' + width + '>>', packed, true)
        : await this.file.stream(head + '/ColorSpace/DeviceRGB', colour, true);
      return { name: this.name('I'), ref, clear };
    }

    async mask(alpha, width, height) {
      const head = '/Type/XObject/Subtype/Image/Width ' + width + '/Height ' + height + '/BitsPerComponent 8/ColorSpace/DeviceGray/Interpolate true';
      const packed = await deflate(predict(alpha, width, height, 1));
      return packed ? this.file.stream(head + '/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 1/Columns ' + width + '>>', packed, true) : this.file.stream(head, alpha, true);
    }

    /** One colour in the outline of a bitmap (a shadow). */
    async stencil(canvas, colour) {
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const alpha = new Uint8Array(canvas.width * canvas.height);
      for (let i = 0; i < alpha.length; i++) alpha[i] = data[4 * i + 3];
      const mask = await this.mask(alpha, canvas.width, canvas.height);
      const ref = await this.file.stream('/Type/XObject/Subtype/Image/Width 1/Height 1/BitsPerComponent 8/ColorSpace/DeviceRGB/SMask ' + mask + ' 0 R', new Uint8Array([colour.r, colour.g, colour.b].map(v => Math.round(v * 255))), true);
      return { name: this.name('I'), ref, clear: true };
    }

    /** A picture of pixels: { image, width, height, orientation }. `scaleFor(w, h)` = points per pixel where it is used (a PNG far finer than print is made smaller). */
    async picture(url, file, scaleFor, mono) {
      const jpeg = mono ? null : readJpeg(file.bytes);
      if (jpeg) {
        const turned = jpeg.orientation > 4;
        if (!this.pictures.has(url)) {
          this.pictures.set(url, (async () => {
            const space = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' }[jpeg.components];
            const profile = jpeg.profile ? await this.file.stream('/N ' + jpeg.components + '/Alternate' + space, jpeg.profile) : 0;
            const ref = await this.file.stream('/Type/XObject/Subtype/Image/Width ' + jpeg.width + '/Height ' + jpeg.height + '/BitsPerComponent 8/Interpolate true/ColorSpace' + (profile ? '[/ICCBased ' + profile + ' 0 R]' : space)
              + (jpeg.components === 4 && jpeg.adobe ? '/Decode[1 0 1 0 1 0 1 0]' : '') + '/Filter/DCTDecode', file.bytes, true);
            return { name: this.name('I'), ref };
          })());
        }
        return { image: await this.pictures.get(url), width: turned ? jpeg.height : jpeg.width, height: turned ? jpeg.width : jpeg.height, orientation: jpeg.orientation };
      }
      let img;
      try { img = await withBlobUrl(file.bytes, file.type, loadImage); } catch (e) { return null; }
      const width = img.naturalWidth || 1;
      const height = img.naturalHeight || 1;
      const dpi = 72 / scaleFor(width, height);
      const factor = Math.min(1, dpi > 1.5 * RASTER_DPI ? RASTER_DPI / dpi : 1, Math.sqrt(MAX_RASTER_PIXELS / (width * height)));
      const key = url + '|' + factor.toFixed(2) + '|' + (mono ? rgb(mono) : '');
      if (!this.pictures.has(key)) {
        const canvas = canvasOf(width * factor, height * factor);
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        this.pictures.set(key, mono ? this.stencil(canvas, mono) : this.pixels(canvas));
      }
      return { image: await this.pictures.get(key), width, height, orientation: 1 };
    }

    /** Reads an SVG picture: its size and its tree. null = not readable. */
    async svgPicture(url, file) {
      if (!this.svgs.has(url)) {
        // The page's content security policy would report style attributes and handlers of the parsed picture: they get other names before the text is parsed.
        const text = new TextDecoder().decode(file.bytes).replace(/<(\/?)style\b/gi, '<$1dtstyle').replace(/\sstyle\s*=\s*(["'])/g, ' data-dt-style=$1').replace(/\s(on[a-z]+)\s*=\s*(["'])/gi, ' data-dt-$1=$2');
        const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
        const ok = root && root.localName === 'svg' && root.namespaceURI === SVG_NS && !root.getElementsByTagName('parsererror').length;
        let entry = null;
        if (ok) {
          const vb = viewBoxOf(root);
          const size = name => { const v = root.getAttribute(name); return v && !/%\s*$/.test(v) ? length(v, 0) : 0; };
          let width = size('width');
          let height = size('height');
          if (vb && !(width > 0 && height > 0)) { if (width > 0) height = width * vb[3] / vb[2]; else if (height > 0) width = height * vb[2] / vb[3]; else { width = vb[2]; height = vb[3]; } }
          entry = { url, root, viewBox: vb, width: width || 300, height: height || 150, forms: new Map() };
        }
        this.svgs.set(url, entry);
      }
      return this.svgs.get(url);
    }

    /** The picture as a form in its own size; null when it uses something that only the browser can draw. */
    async svgForm(picture, scale, mono) {
      const key = mono ? rgb(mono) : '';
      if (!picture.forms.has(key)) {
        picture.forms.set(key, (async () => {
          // the form is used at several sizes: enough decimals for a whole poster
          const canvas = new Canvas(this, Math.max(scale, 1000 / Math.max(picture.width, picture.height)), mono);
          try {
            const drawing = new Drawing(this, picture.root);
            if (picture.root.getElementsByTagName('text').length || picture.root.getElementsByTagName('foreignObject').length) throw new Unsupported('text');
            const style = styleOf(picture.root, ROOT_STYLE, drawing);
            const vb = picture.viewBox;
            canvas.save();
            canvas.clipTo(rectPath(0, 0, picture.width, picture.height));
            if (vb) canvas.transform(multiply(fitBox(picture.root.getAttribute('preserveAspectRatio'), vb[2], vb[3], 0, 0, picture.width, picture.height).m, [1, 0, 0, 1, -vb[0], -vb[1]]));
            drawing.view = vb ? [vb[2], vb[3]] : [picture.width, picture.height];
            await drawing.children(canvas, picture.root, style);
            canvas.restore();
          } catch (e) {
            if (e instanceof Unsupported) return null;
            throw e;
          }
          return (await this.form(canvas, false)) || { name: this.name('X'), ref: await this.file.stream('/Type/XObject/Subtype/Form/BBox[0 0 1 1]', ''), box: null };
        })());
      }
      return picture.forms.get(key);
    }

    /** Draws an SVG of the engine: its user units become the units of the canvas. `around` draws one child of the svg (used for the bleed). */
    async drawSvg(canvas, svg, around) {
      const drawing = new Drawing(this, svg);
      const vb = viewBoxOf(svg) || [0, 0, 1, 1];
      drawing.view = [vb[2], vb[3]];
      const style = styleOf(svg, ROOT_STYLE, drawing);
      try {
        for (const child of Array.from(svg.children)) {
          if (around) await around(child, target => this.safeNode(drawing, target, child, style));
          else await this.safeNode(drawing, canvas, child, style);
        }
      } finally { drawing.dispose(); }
    }

    /** One element of the page; if it needs something PDF has not, the element (and only it) becomes a picture. */
    async safeNode(drawing, canvas, node, style) {
      const mark = { out: canvas.out.length, ctm: canvas.ctm, clip: canvas.clip, box: canvas.box, shape: canvas.shape, state: Object.assign({}, canvas.state), stack: canvas.stack.length };
      try { await drawing.node(canvas, node, style); } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
        canvas.out.length = mark.out;
        canvas.stack.length = mark.stack;
        Object.assign(canvas, { ctm: mark.ctm, clip: mark.clip, box: mark.box, shape: mark.shape, state: mark.state });
        canvas.precision();
        const vb = viewBoxOf(drawing.root) || [0, 0, 1, 1];
        const box = { x1: vb[0], y1: vb[1], x2: vb[0] + vb[2], y2: vb[1] + vb[3] };
        const picture = await drawing.raster(canvas, [node.cloneNode(true)], box, {});
        drawing.bitmap(canvas, await this.pixels(picture), box.x1, box.y1, vb[2], vb[3]);
      }
    }

    /** The drawing of a page or label as a form, once per svg (copies of a label share it). */
    svgOnce(svg, scale) {
      if (!this.drawn.has(svg)) {
        this.drawn.set(svg, (async () => { const canvas = new Canvas(this, scale); await this.drawSvg(canvas, svg); return this.form(canvas, false); })());
      }
      return this.drawn.get(svg);
    }

    async endPage(canvas, boxes) {
      const content = await this.file.stream('', canvas.out.join('\n'));
      const box = b => '[' + b.map(v => num(v, 3)).join(' ') + ']';
      this.pages.push(this.file.add('<</Type/Page/Parent ' + this.tree + ' 0 R/MediaBox' + box(boxes.media) + (boxes.bleed ? '/BleedBox' + box(boxes.bleed) : '') + (boxes.trim ? '/TrimBox' + box(boxes.trim) : '')
        + '/Group<</S/Transparency/CS/DeviceRGB>>/Resources' + canvas.resourceText() + '/Contents ' + content + ' 0 R>>'));
    }

    /** A page of paper in mm with drawings on it. */
    async addPage(page) {
      const w = page.width * PT_PER_MM;
      const h = page.height * PT_PER_MM;
      const canvas = new Canvas(this, 1);
      canvas.state = Object.assign({}, DEFAULTS);
      canvas.transform([PT_PER_MM, 0, 0, -PT_PER_MM, 0, h]);
      if (page.marks) { canvas.set('stroke', '0 0 0', '0 0 0 RG'); canvas.set('width', '0.1', '0.1 w'); canvas.op(canvas.path(parsePath(page.marks)) + 'S'); }
      for (const item of page.items || []) {
        const vb = viewBoxOf(item.svg);
        if (!vb) continue;
        const m = [item.w / vb[2], 0, 0, item.h / vb[3], item.x - vb[0] * item.w / vb[2], item.y - vb[1] * item.h / vb[3]];
        const form = await this.svgOnce(item.svg, canvas.scale() * scaleOf(m));
        if (!form) continue;
        canvas.save();
        canvas.clipTo(rectPath(item.x, item.y, item.w, item.h));
        canvas.transform(m);
        canvas.form(form);
        canvas.restore();
      }
      await this.endPage(canvas, { media: [0, 0, w, h] });
    }

    /** One page of a design in its real size; with `bleed` (mm) the sheet is larger, has crop marks, and what reaches the edge of the page goes on behind it. */
    async addDesignPage(svg, doc, bleed) {
      const perUnit = doc.unit === 'px' ? PT_PER_PX : PT_PER_MM;
      const w = doc.width * perUnit;
      const h = doc.height * perUnit;
      const canvas = new Canvas(this, 1);
      canvas.state = Object.assign({}, DEFAULTS);
      if (!(bleed > 0)) {
        canvas.transform([perUnit, 0, 0, -perUnit, 0, h]);
        await this.drawSvg(canvas, svg);
        await this.endPage(canvas, { media: [0, 0, w, h], trim: [0, 0, w, h] });
        return;
      }
      const b = bleed * PT_PER_MM;
      const margin = b + 6 * PT_PER_MM; // room for the marks: they start where the bleed ends
      canvas.save();
      canvas.transform([perUnit, 0, 0, -perUnit, margin, margin + h]);
      const more = b / perUnit;
      const outer = { x1: -more, y1: -more, x2: doc.width + more, y2: doc.height + more };
      canvas.clipTo(rectPath(outer.x1, outer.y1, outer.x2 - outer.x1, outer.y2 - outer.y1));
      await this.drawSvg(canvas, svg, (child, draw) => this.withBleed(canvas, child, draw, doc, more));
      canvas.restore();
      this.cropMarks(canvas, margin, b, w, h, doc.fold);
      const box = d => [margin - d, margin - d, margin + w + d, margin + h + d];
      await this.endPage(canvas, { media: [0, 0, w + 2 * margin, h + 2 * margin], bleed: box(b), trim: box(0) });
    }

    /** An element that ends exactly at the edge of the page goes on as its own mirror image; one that sticks out has its own continuation; the rest stays as it is. */
    async withBleed(canvas, child, draw, doc, more) {
      if (child.localName === 'rect' && child.getAttribute('data-dt-background')) {
        // the colour or gradient of the page: simply a larger rectangle (a gradient goes on with its last colour)
        const kept = ['x', 'y', 'width', 'height'].map(n => [n, child.getAttribute(n)]);
        for (const [n, v] of [['x', -more], ['y', -more], ['width', doc.width + 2 * more], ['height', doc.height + 2 * more]]) child.setAttribute(n, String(v));
        await draw(canvas);
        kept.forEach(([n, v]) => child.setAttribute(n, v));
        return;
      }
      const own = canvas.child();
      await draw(own);
      const form = await this.form(own, false);
      if (!form) return;
      if (!own.shape) { canvas.form(form); return; } // only text: it never runs over the edge
      const s = own.shape;
      const eps = 0.15 * PT_PER_MM / canvas.scale();
      const wide = Math.min(s.x2, doc.width) - Math.max(s.x1, 0) >= 0.98 * doc.width;
      const tall = Math.min(s.y2, doc.height) - Math.max(s.y1, 0) >= 0.98 * doc.height;
      const ends = (over, whole) => Math.abs(over) <= eps || (over > 0 && over < more && whole); // over = how far it sticks out
      const columns = [0];
      const rows = [0];
      if (s.x2 > 0 && ends(-s.x1, tall)) columns.push(-1);
      if (s.x1 < doc.width && ends(s.x2 - doc.width, tall)) columns.push(1);
      if (s.y2 > 0 && ends(-s.y1, wide)) rows.push(-1);
      if (s.y1 < doc.height && ends(s.y2 - doc.height, wide)) rows.push(1);
      const seam = own.clear ? 0 : 0.2 * PT_PER_MM / canvas.scale(); // the copies reach a little below the element, so that no viewer shows a light line between them
      let copy = form;
      if (columns.length + rows.length > 2 && child.querySelector('text')) {
        const quiet = new Canvas(this, canvas.scale(), null, true);
        await draw(quiet);
        copy = await this.form(quiet, false);
      }
      const range = (side, size) => (side < 0 ? [-more, seam] : (side > 0 ? [size - seam, size + more] : [0, size]));
      for (const c of columns) {
        for (const r of rows) {
          if (!c && !r) continue;
          const [x1, x2] = range(c, doc.width);
          const [y1, y2] = range(r, doc.height);
          canvas.save();
          canvas.clipTo(rectPath(x1, y1, x2 - x1, y2 - y1));
          canvas.transform([c ? -1 : 1, 0, 0, r ? -1 : 1, c > 0 ? 2 * doc.width - seam : (c < 0 ? seam : 0), r > 0 ? 2 * doc.height - seam : (r < 0 ? seam : 0)]);
          canvas.form(copy);
          canvas.restore();
        }
      }
      canvas.form(form);
    }

    /** Fine lines at the corners (and dashed ones where a card is folded), outside of the bleed. */
    cropMarks(canvas, margin, bleed, w, h, fold) {
      const from = margin - bleed - 0.5 * PT_PER_MM;
      const to = from - 5 * PT_PER_MM;
      const lines = [];
      const right = 2 * margin + w;
      const top = 2 * margin + h;
      for (const x of [margin, margin + w]) lines.push([x, to, x, from], [x, top - to, x, top - from]);
      for (const y of [margin, margin + h]) lines.push([to, y, from, y], [right - to, y, right - from, y]);
      const draw = list => canvas.op(list.map(l => num(l[0], 3) + ' ' + num(l[1], 3) + ' m ' + num(l[2], 3) + ' ' + num(l[3], 3) + ' l ').join('') + 'S');
      canvas.save();
      canvas.op('0 0 0 RG 0.25 w 0 J []0 d');
      canvas.state.alpha = canvas.state.alpha === '1/1' ? '1/1' : null;
      canvas.alpha(1, 1);
      draw(lines);
      if (fold) {
        canvas.op('[2 1.5]0 d');
        const x = margin + w / 2;
        const y = margin + h / 2;
        draw(fold === 'vertical' ? [[x, to, x, from], [x, top - to, x, top - from]] : [[to, y, from, y], [right - to, y, right - from, y]]);
      }
      canvas.restore();
    }

    async finish() {
      let i = 0;
      for (const font of this.fonts.values()) if (font.spacings.size) await font.write(this.file, i++);
      this.file.set(this.tree, '<</Type/Pages/Count ' + this.pages.length + '/Kids[' + this.pages.map(p => p + ' 0 R').join(' ') + ']>>');
      const title = String(this.options.title || '').trim();
      const lang = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(this.options.lang || '') ? '/Lang(' + this.options.lang + ')' : '';
      const root = this.file.add('<</Type/Catalog/Pages ' + this.tree + ' 0 R' + lang + (title ? '/ViewerPreferences<</DisplayDocTitle true>>' : '') + '>>');
      const d = new Date();
      const two = n => String(n).padStart(2, '0');
      const date = '(D:' + d.getUTCFullYear() + two(d.getUTCMonth() + 1) + two(d.getUTCDate()) + two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds()) + 'Z)';
      const info = this.file.add('<<' + (title ? '/Title' + pdfText(title) : '') + '/Creator(MatCan)/Producer(MatCan)/CreationDate' + date + '>>');
      return this.file.blob(root, info);
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------------------------------------------------

  /** An empty file for pages of paper (series): { addPage, finish }. */
  function create(options) {
    const pdf = new PdfDocument(options);
    return { addPage: page => pdf.addPage(page), finish: () => pdf.finish() };
  }

  /** Pages of a design as one PDF: every page in the size of the design. */
  async function fromDesign(input, values, options) {
    const opts = options || {};
    const engine = global.DtEngine;
    const doc = engine.normalize(input);
    const pages = opts.pages && opts.pages.length ? opts.pages : doc.pages.map((p, i) => i);
    const pdf = new PdfDocument({ title: opts.title, lang: opts.lang || doc.locale, fonts: opts.fonts });
    for (let i = 0; i < pages.length; i++) {
      if (typeof opts.onPage === 'function') opts.onPage(i, pages.length);
      const svg = await engine.render(doc, values, { page: pages[i], assetUrl: opts.assetUrl, fonts: opts.fonts, icon: opts.icon });
      await pdf.addDesignPage(svg, doc, Number(opts.bleed) || 0);
    }
    return pdf.finish();
  }

  global.DtPdf = Object.freeze({ fromDesign, create, preload: () => loadFontkit().then(() => true, () => false) });
})(window);
