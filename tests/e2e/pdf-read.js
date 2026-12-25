'use strict';
// A small reader for the PDF files that js/dt-pdf.js writes (pdf-check.js, output-check.js): it walks the cross-reference table, unpacks the streams and gives the pages with their
// boxes, the text a person can search and copy (through the ToUnicode tables), the fonts and the pictures. It reads OUR files only: other writers use object streams, other operators ...
const zlib = require('zlib');

/** @returns {{ problems: string[], title: string, pages: { media: number[], bleed: number[]|null, trim: number[]|null, text: string, fonts: string[], images: object[] }[] }} */
function readPdf(buffer) {
  const problems = [];
  const raw = buffer.toString('latin1');
  if (!raw.startsWith('%PDF-1.7')) { problems.push('no PDF header'); }
  const start = Number((/startxref\n(\d+)\n%%EOF\n$/.exec(raw) || [])[1]);
  const head = /^xref\n0 (\d+)\n/.exec(raw.slice(start, start + 40));
  if (!head) { return { problems: problems.concat('no cross-reference table'), title: '', pages: [] }; }
  const objects = new Map();
  for (let i = 1; i < Number(head[1]); i++) {
    const at = Number(raw.substr(start + head[0].length + 20 * i, 10));
    const mark = i + ' 0 obj\n';
    if (raw.substr(at, mark.length) !== mark) { problems.push('object ' + i + ' is not where the table says'); continue; }
    const from = at + mark.length;
    const length = /^<<[\s\S]*?\/Length (\d+)>>stream\n/.exec(raw.slice(from, from + 200000));
    const end = raw.indexOf('\nendobj\n', length ? from + length[0].length + Number(length[1]) : from);
    if (length && raw.slice(from).startsWith('<<') && raw.slice(from, from + length[0].length).indexOf('\nendobj\n') < 0) {
      const dict = length[0].slice(0, -7);
      const data = buffer.subarray(from + length[0].length, from + length[0].length + Number(length[1]));
      if (raw.substr(from + length[0].length + Number(length[1]), 10) !== '\nendstream') { problems.push('stream ' + i + ' has the wrong length'); }
      objects.set(i, { dict, data });
    } else { objects.set(i, { dict: raw.slice(from, end), data: null }); }
  }
  const unpack = o => (/\/FlateDecode/.test(o.dict) ? zlib.inflateSync(o.data) : o.data);
  const box = (dict, name) => { const m = new RegExp('/' + name + '\\[([^\\]]+)\\]').exec(dict); return m ? m[1].split(' ').map(Number) : null; };
  const named = (dict, kind) => {
    const m = new RegExp('/' + kind + '<<([^>]*)>>').exec(dict);
    return new Map(Array.from((m ? m[1] : '').matchAll(/\/(\w+) (\d+) 0 R/g), x => [x[1], Number(x[2])]));
  };
  const fontTexts = new Map();
  const fontText = ref => {
    if (!fontTexts.has(ref)) {
      const map = new Map();
      const unicode = objects.get(Number(/\/ToUnicode (\d+) 0 R/.exec(objects.get(ref).dict)[1]));
      for (const m of unpack(unicode).toString('latin1').matchAll(/^<([0-9A-F]{4})><([0-9A-F]+)>$/gm)) {
        map.set(m[1], (m[2].match(/.{4}/g) || []).map(h => String.fromCharCode(parseInt(h, 16))).join(''));
      }
      fontTexts.set(ref, map);
    }
    return fontTexts.get(ref);
  };
  const walk = (content, dict, page) => {
    const fonts = named(dict, 'Font');
    const pictures = named(dict, 'XObject');
    let font = null;
    for (const m of content.matchAll(/\/(\w+) [\d.]+ Tf|\[(<[^\]]*>)\]TJ|\/(\w+) Do|\bBT\b/g)) {
      if (m[1]) {
        font = fonts.get(m[1]);
        const name = /\/BaseFont\/([^/\s]+)/.exec(objects.get(font).dict)[1].replace(/^[A-Z]{6}\+/, '');
        if (!page.fonts.includes(name)) { page.fonts.push(name); }
      } else if (m[2]) {
        for (const h of m[2].matchAll(/<([0-9A-F]*)>/g)) { page.text += (h[1].match(/.{4}/g) || []).map(g => fontText(font).get(g) || '').join(''); }
      } else if (m[3]) {
        const o = objects.get(pictures.get(m[3]));
        if (/\/Subtype\/Form/.test(o.dict)) { walk(unpack(o).toString('latin1'), o.dict, page); }
        else { page.images.push({ width: Number(/\/Width (\d+)/.exec(o.dict)[1]), height: Number(/\/Height (\d+)/.exec(o.dict)[1]), jpeg: /DCTDecode/.test(o.dict), mask: /\/SMask/.test(o.dict), data: o.data }); }
      } else { page.text += '\n'; }
    }
  };
  const root = Number((/\/Root (\d+) 0 R/.exec(raw.slice(start)) || [])[1]);
  const tree = objects.get(Number(/\/Pages (\d+) 0 R/.exec(objects.get(root).dict)[1]));
  const pages = Array.from(/\/Kids\[([^\]]*)\]/.exec(tree.dict)[1].matchAll(/(\d+) 0 R/g), m => {
    const { dict } = objects.get(Number(m[1]));
    const page = { media: box(dict, 'MediaBox'), bleed: box(dict, 'BleedBox'), trim: box(dict, 'TrimBox'), text: '', fonts: [], images: [] };
    walk(unpack(objects.get(Number(/\/Contents (\d+) 0 R/.exec(dict)[1]))).toString('latin1'), dict.slice(dict.indexOf('/Resources')), page);
    return page;
  });
  const info = objects.get(Number((/\/Info (\d+) 0 R/.exec(raw.slice(start)) || [])[1]));
  const title = /\/Title<FEFF([0-9A-F]*)>/.exec(info ? info.dict : '');
  return { problems, title: title ? (title[1].match(/.{4}/g) || []).map(h => String.fromCharCode(parseInt(h, 16))).join('') : '', pages };
}

module.exports = { readPdf };
