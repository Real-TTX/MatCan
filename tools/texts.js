/* Checks the texts of the editor: node tools/texts.js
   Every say('…') of the scripts, every fixed text of the pages a program shows and every word of the program needs its English text in wwwroot/js/dt-text.en.js; a text nobody uses any more is reported, too.
   Ends with 1 when something is missing. The same check runs in the tests (EditorTextTests). */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const web = path.join(__dirname, '..', 'src', 'MatCan', 'wwwroot', 'js');

function tables() {
  const out = { en: {}, program: { de: {}, en: {} } };
  const run = (file, add) => vm.runInNewContext(fs.readFileSync(path.join(web, file), 'utf8'), { DtText: { add, page() { } } });
  run('dt-text.en.js', (lang, table) => Object.assign(out.en, table));
  run('dt-text.program.js', (lang, table) => Object.assign(out.program[lang], table));
  return out;
}

const text = String.raw`'((?:[^'\\]|\\.)*)'`;
const plain = (s) => vm.runInNewContext("'" + s + "'");
const used = new Map();
const use = (key, where) => { if (!used.has(key)) { used.set(key, where); } };
for (const file of fs.readdirSync(web).filter((f) => f.endsWith('.js') && !f.startsWith('dt-text'))) {
  const source = fs.readFileSync(path.join(web, file), 'utf8');
  if (/function say\(|var say = /.test(source)) { continue; } // pages with a word of their own of that name; no program shows them
  for (const m of source.matchAll(new RegExp('\\bsay\\(' + text, 'g'))) { use(plain(m[1]), file); }
  for (const m of source.matchAll(new RegExp('\\bsay\\.of\\(' + text + ',\\s*' + text, 'g'))) { use(plain(m[1]) + ':' + plain(m[2]), file); }
}

const { en, program } = tables();
const missing = [...used].filter(([key]) => !(key in en)).map(([key, where]) => where + ': ' + key);
for (const key of Object.keys(program.de)) {
  if (!(key in program.en)) { missing.push('dt-text.program.js (en): ' + key); }
  if (!(key in en) && !used.has(key)) { missing.push('dt-text.program.js, no such text: ' + key); }
}
for (const key of Object.keys(program.en)) { if (!(key in program.de)) { missing.push('dt-text.program.js (de): ' + key); } }
const holes = (s) => (s.match(/\{\d+\}/g) || []).sort().join();
for (const [name, table] of [['dt-text.en.js', en], ['dt-text.program.js', program.en], ['dt-text.program.js', program.de]]) {
  for (const key of Object.keys(table)) { if (holes(key) !== holes(table[key])) { missing.push(name + ', other placeholders: ' + key); } }
}
missing.forEach((line) => console.log(line));
console.log(used.size + ' texts in the scripts, ' + Object.keys(en).length + ' English ones, ' + Object.keys(program.de).length + ' words of the program, ' + missing.length + ' problems');
process.exitCode = missing.length ? 1 : 0;
