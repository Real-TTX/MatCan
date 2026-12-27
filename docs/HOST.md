# The editor in the window of a program

MatCan for Windows and macOS (repository `MatCanDesktop`) shows this editor in the browser of the system and draws parts of the surface itself. This file is the contract between the two. A change of it begins here.

The program may be older or newer than the page: a page of a server is the one of that server. So both sides only ever add, and leave out what the other does not know. In a browser there is no program, and nothing of this runs.

## How the two find each other

`_Designer.cshtml` and `_Print.cshtml` load `/app/desktop.js` in the window of a program (`docs/APPS-API.md`), before anything of the editor. That script belongs to the program and sets

```js
window.DtHost = {
  version: 1,
  language: 'en',          // of the program; the page has 'de' and 'en', any other stays German
  locale: 'en-GB',         // for dates and numbers of the surface
  native: ['head'],        // the parts the program draws itself
  send(name, value) { },   // the page says something; of two under one name only the last one counts
  on(name, handler) { },   // the program says something
};
```

A program from before this contract sets no `DtHost`. Then the page is as it always was, and the program reads its head from the page.

## Texts

- `say('Seite {0}', n)` (`js/dt-text.js`): the German text is the key. `say.of('history', 'Verlauf')` is the same word with another meaning.
- `js/dt-text.en.js`: the English texts, also names that arrive as data (formats, occasions, groups).
- `js/dt-text.program.js`: the words that are different in a program, in both languages. A design there is a file, so nothing is uploaded or downloaded: "Uploads" is "Bilder", "Herunterladen" is "Exportieren".
- Names of templates, motifs, pictures and fonts stay as they are, and so do most messages of a server.
- `node tools/texts.js` and `EditorTextTests` find a text without its translation. Never put a German text into a script without `say`, and never compare with a translated one.

## The head

`native` has `head`: the head of the page is hidden, the program shows it in its title bar. The page sends `head` whenever something of it has changed:

```js
{
  design: 12, name: 'Sommerfest',
  save: 'saved',           // saved, dirty, saving, offline, error, conflict, readonly
  canUndo: true, canRedo: false,
  file: [                  // the menu "Datei"; null is a line
    { id: 'new', label: 'Neues Design …', icon: 'file-plus', disabled: false, reason: null }, null, …
  ],
  offers: ['series', 'share', 'copy'],   // what only a server has
  people: '3 Personen haben Zugriff',    // null for nobody
  editors: 1,              // how many of them have it open now
}
```

`label` is in the language of the program, `icon` a name of Lucide. An entry the program does not know is shown all the same: its `id` is all it takes to press it.

Ids of the menu: `new`, `copy`, `size`, `download`, `print`, `pass` (the design as a file), `credits`, `properties`, `history`, `keys`. An id never changes its meaning.

| The program says | With | The page |
| --- | --- | --- |
| `press` | `undo`, `redo`, `print`, `download`, `series`, `share`, `copy`, `people`, `file:<id>` | does it; the words of an open text field go into the document first |
| `rename` | the new name | checks and saves it, then sends `head` |

## What the program does with the page besides

`desktop.js` saves files, chooses files and prints where the browser of the system cannot, and saves before the window closes (`DtDesigner.save.flush()`, then `DtDesigner.save.leaveTo(address)`). These two functions keep their names.
