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
  native: ['head', 'options', 'side', 'foot', 'dialogs', 'print'],   // the parts the program draws itself
  send(name, value) { },   // the page says something; of two under one name only the last one counts, but for pictures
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

## The row of options

`native` has `options`: the program draws the row between its title bar and the design (Position, Effekte, colours, fonts, cropping …), with everything that opens from it. The page hides its own row and sends `options` whenever something of it has changed, all of it at once:

```js
{
  n: 17,                   // the last order that was carried out (below)
  kind: 'text',            // page, text, image, strip, shape, line, icon, qr, barcode, group, multi
  mode: false,             // true: only this counts now (cropping), nothing goes into "Mehr"
  row: [control, null, …], // from left to right; null is a line between two groups
  leave: ['Abstand', …],   // the keys of those that go into "Mehr" when the row is too narrow, the first one first; who is not named stays
  rest: [control, …],      // always in "Mehr"
  form: null,              // the flyout that is open
  menu: null,              // the menu that is open
}
```

A control: `{ key, kind, label, title, icon, word, text, opens, chevron, on, off, hidden, main, value … }`. `text` stands beside the icon on the row, `word` in "Mehr". `on` is `'true'`, `'false'`, `'mixed'` or null for one that cannot be on. A `key` is the name in the language of the page; it means something only to the page.

| `kind` | What it is |
| --- | --- |
| `button` | an icon, or words |
| `colour` | `value`: `'#1fb3d6'`, a gradient `{ angle, stops: [{ offset, color }] }` or null; `glyph`: a letter instead of the icon |
| `font` | `value`: the family, `picture`: its name in its own letters |
| `size` | the size of letters: `value`, `mixed` ("31+"), `options` (the usual ones), `less` and `more` (what the two buttons beside it are called) |
| `slider` | `value`, `min`, `max`, `step`, `unit` |
| `input` | a line of text: `value`, `placeholder`, `most` |
| `slots` | the places of a strip of pictures: `slots: [{ title, more, icon, picture, off }]` |
| `title`, `note`, `status` | `text`; a status is a warning |

A form: `{ id, key, title, width, fields, values, hidden, off }`. It belongs to the control `key`; the same `id` with other fields is the same flyout. The fields are those of `MatField` in MatDesktop (repository `MatDesign`): `slider`, `number`, `choice`, `list`, `toggle`, `switch`, `colour`, `paint` (the same, open), `buttons`, `tiles`, `pick` (a long list with a search), `heading`, `hint`. `values` has what stands in them, `hidden` and `off` the keys of those that are not there or cannot be used.

A menu: `{ id, key, items: [{ label, header, icon, checked, disabled, reason, danger, shortcut, items }, null, …] }`.

A kind the program does not know is left out by it. The page never leaves something out: what is new comes with a `label` and an `icon`, so a button can always be made of it.

The program says `option` with one JSON object. Every order has a number `n` that grows by one; the page answers each with the next `options`. What it says with a smaller `n` is older than what somebody has done since, and the program does not show it.

| `do` | With | The page |
| --- | --- | --- |
| `press` | `key`, `part` (of a size `less` or `more`, of a strip `2` or `2:menu`), `x` and `width` of the button | presses the control; a form or a menu may follow. What the page draws itself (the icons to choose from) opens at `x` |
| `fill` | `form` (none for a control of the row), `key`, `value`, `moving` | sets the value; as long as it is `moving` it is one step of undo |
| `choose` | `id` of the menu, `at`: `[2, 0]` is the first entry of the menu in the third | does it, the menu is gone |
| `close` | `id` of a form or a menu | forgets it: the flyout was closed |
| `take` | `form`, `key` of a colour with `takes` | takes the colour from the screen. It needs a press in the page, or a program that runs it as one |

A form can also come without a press ("Hintergrundfarbe …" in the menu of the page), and it goes when somebody presses the page.

### Pictures

Options and slots may have a `picture`: a name such as `font:Inter`, `effect:shadow|700|Inter` or `asset:…`. The program says `picture` with the name when it needs it; the page answers with `picture`: `{ name, blob, scale, mask }`, a PNG with `scale` points for each px. Of a `mask` only the shape counts, the program gives it the colour of its text. Until it is there, and when it never comes, the words of the option stand there.

### Adding a control of the row

Nothing has to be done for the program: a button made with `c.button`, a popover of `D.ui.*` and a menu of `D.menu.open` describe themselves (`js/designer.options.js` reads the elements). Something made by hand says what it is with `D.ui.tell(element, { kind, title, value(), fill(value, moving), … })`. `tests/e2e/options-check.js` presses every control of every kind and fails for one that is not in the description.

## The column

`native` has `side` (only together with `options`): the program draws the areas at the left (Vorlagen, Elemente, Text ...) and what is in them. The page hides its rail and its panel and sends `side` whenever something of them has changed. It is laid out for a large window from then on, however narrow what is left for it: it is neither a phone nor a tablet.

```js
{
  n: 17,                   // the last order that was carried out, counted for itself: the row has numbers of its own
  areas: [{ id, label, title, icon, hidden, badge, accent }, …],
  current: 'elements',     // the area that is open, or null
  off: false,              // true: the page has a question open, nothing else can be used
  panel: {                 // what is in it; null: closed
    id, title,
    back: false,           // true: a page above the area (Position, Effekte, Anpassen), with a way back
    isPage: false,         // true: the page draws it itself, beside the areas of the window (KI, Kommentare, Fotos)
    place: 'elements|',    // another one: begin at the top again
    form: { fields, values, hidden, off },   // of a page above the area, as in the row
    blocks: [block, …],    // of an area, one below the other
  },
}
```

When nothing but the number has changed it sends `{ n, same: true }`.

A block: `{ kind, key … }`. A `key` stays the same as long as it is the same thing.

| `kind` | What it is |
| --- | --- |
| `search` | `title` (what to look for), `value`; `first`: Enter takes the first one that was found (`press`, `part`: `enter`) |
| `chips` | `title`, `options: [{ value, text }]`, `value` (null: they only lead somewhere) |
| `list` | `title`, `options`, `value`, `off`, `label` (above it); `pair`: two of them beside each other |
| `heading` | `title`, `small`, `detail` (how many); `action`: words at its end that can be pressed, `label` what they do |
| `back` | the way back from a whole section: `title`, `detail` (how many), `label` |
| `button` | `text`, `title`, `icon`, `main`, `quiet`, `off` |
| `hint` | `parts: [{ text, link }]`: with `link` it can be pressed |
| `icon` | above the words of an empty area |
| `drop` | where files can be dropped: `icon`, `title`, `text`, `off` |
| `colours` | `colours: [{ key, title }]`: the key is the colour |
| `tiles` | `columns`, `look`, `turns`, `items`, `more` (there are more of them) |
| `layers` | `rows`, the front one first; `off`: they can only be chosen |
| `step` | `text` between two buttons, `back` and `on`: `{ title, off }` |
| `buttons` | `buttons: [{ key, text, title, icon, main, danger, off }]` beside each other; without `text` the icon stands alone |
| `form` | `form` as of a panel; `wrong`: why it was not taken; `first`: it was asked for, its first field gets the keys, and Enter takes all of it |
| `picture` | `picture` (or null, then `icon`) with `text` beside it |
| `card` | `title`, `tag`, `detail`, `label` (below the title), `open`; `action` what the button with the `icon` at its corner does; `blocks` inside |
| `alert` | `title`, `lines: [{ text, action }]`: `action` are the words of a button at the end of the line |
| `people` | `title`, `people`: people and teams, or places; `look`: `press` (each row is one button), `chips` (small ones beside each other, their button takes them away) or null |
| `text` | `text`: a long one, to be read and marked, as it was written |
| `copy` | `value` to be copied, with `text` and `icon` of the button; `done`: what to say when it was. The program copies it itself: the page has not the keys while a window lies above it |

`centred` stands with what is in the middle of an empty area.

A tile: `{ key, title, label, detail, picture, mask, icon, dark, ratio, height, off, busy, variants, links, current, chosen }`. `chosen` is the one that stands there now. `label` and `detail` stand below the picture. The `look` of the grid says how it is drawn: `paper` (a drawing on the light paper, `dark` on a dark one), `icon`, `media` (a file of the library), `template` (4 : 3), `combo` (as wide and high as `ratio` says), `row` (one below the other, the picture is a line of text `height` px large), `sample` (the same with the `label` above it; `detail` and `icon` at its end say what a press does). `variants: [{ key, title, picture, dark, colours }]` are the same thing in other colours or shapes: with `turns` the dots below turn the tile, else they open all of them, each can be pressed and dragged.

A layer: `{ id, title, icon, depth, open, hidden, dim, locked, selected }`. `open` is null for one that is no group; what is in a group that is closed is not among the rows. `dim`: it is not seen, because it or a group around it is hidden.

One of `people`: `{ key, title, detail, note, initials, icon, colour, link, linkTitle, text, options, value, buttons }`. `initials` or an `icon` stand on a round ground of the `colour`; `detail` and the `link` (or `parts`: `[{ text, link }]` as in a `hint`) below the name, `note` below those; at the end `text` or a choice (`options`, `value`), then `buttons` as in the block `buttons`.

The key of a block inside a card begins with the key of the card: `field:Preis/form`.

The program says `side` with one JSON object, with `n` as in the row:

| `do` | With | The page |
| --- | --- | --- |
| `area` | `id` | opens the area, or closes it when it is the open one |
| `close`, `back` | | closes the panel; goes back to the area |
| `press` | `key`, `part` (the link of a hint, a colour, one of the buttons, a line of an alert, `back` or `on` of a step, `enter` in a form or a search), `item` and `part` (a tile and its variant; a row of `people` and one of its buttons or `link`; a layer and `pick`, `more` to choose it too, `eye`, `lock`, `fold`, `up`, `down`) | does what a press does |
| `move` | `key`, `item`, `to`, `where` (`above`, `below`, `into`) | the layer goes there; not into itself |
| `turn` | `key`, `item`, `part` | the tile shows this variant from now on |
| `fill` | `key`, `value`, for a field `form` (the id of the panel) and `moving`; for a form among the blocks `item` (the field) and `moving`; for a row of `people` `item`; for the name of a layer `item` | sets it |
| `take` | `form`, `key` | a colour from the screen, as in the row |
| `more` | `key` | gets more tiles |
| `drag` | `key`, `item`, `part`, `phase` (`start`, `move`, `end`, `cancel`), `x`, `y` | something is dragged out of the column: the program says where the pointer is, in px of the page and also beside it; the page draws what hangs on it and drops it |

`files` comes with a list of `File`: they were dropped on the column.

The pictures of the tiles come as those of the row do, by their name. What was asked for last is drawn first: that is what somebody sees now.

**Another area:** made of `D.ui.*`, headings, hints and buttons it describes itself. A tile says what it shows with `D.ui.tile`, its grid with `D.ui.tiles`, the end of a long one is a `D.ui.pager`. What nobody can draw from a description stays a page: `PAGES` in `js/designer.side.js`. `tests/e2e/side-check.js` compares what is described with what is there.

## The foot

`native` has `foot` (only together with `options`): the program draws what lies below the design, the strip of pages, the zoom and the snapping. The page hides its own and sends `foot` whenever something of it has changed, all of it at once:

```js
{
  n: 17,                   // the last order that was carried out, counted for itself
  off: false,              // true: the page has a question open
  ratio: 0.7071,           // of a page, width by height
  current: 'p1', count: '1 / 3',
  pages: [{ id, label, title, picture }, …],
  moves: true,             // they can be put in another order
  add: { title, off },     // null: this person may not
  folded: false,           // only the zoom is seen, the strip is folded away
  zoom: { value: 100, min: 10, max: 400, fits: true },   // value may lie beyond min and max: those are the ends of the slider
  snaps: true,
  words: { fold, more, smaller, larger, zoom, choose, fit, snap },   // what the buttons are called
  menu: null,              // { id, page, items } as in the row; page is null for the menu of the zoom
}
```

A `picture` has another name as soon as the page looks different. Until the new one is there the old one stays.

The program says `foot` with one JSON object, with `n` as in the row:

| `do` | With | The page |
| --- | --- | --- |
| `page` | `id` | shows it |
| `move` | `id`, `to` | the page gets this place, counted without itself |
| `add` | | adds one at the end |
| `menu` | `id` of a page, none for the steps of the zoom | the menu follows |
| `choose`, `close` | `id` of the menu, `at` | as in the row |
| `zoom` | `value` in percent | |
| `step` | `by`: 1 or -1 | the next step of the zoom |
| `fit`, `snap`, `fold` | | fits the page into the view; turns the snapping, the strip on or off |

`tests/e2e/foot-check.js` carries out all of them.

## Dialogs, questions and menus

`native` has `dialogs` (only together with `options`): what the page asks is a window of the program, and a menu that opens in the page (a right click on the design, "⋯" at an element) is a menu of the program. The page builds its dialogs as in a browser and does not show them. It sends `dialogs` whenever something of them has changed, all of it at once:

```js
{
  n: 17,                   // the last order that was carried out, counted for itself
  dialogs: [               // the first one is asked first, each one above the one before
    {
      id: 'd3', title: 'Größe ändern', icon: 'scaling',
      form: { fields, values, hidden, off },   // as in the row
      head: null, blocks: null,     // instead of a form: blocks as in the column; those of the head stay when the others scroll
      status: null,                 // a line at its foot
      problem: null,                // why something could not be done; gone with the next order
      narrow: false,                // true: its blocks are read from top to bottom, not looked through (sharing)
      drops: false,                 // files can be dropped on it and pasted
      buttons: [{ key, text, icon, look, off, aside, copy, done }, …],   // look: main, danger or null; aside: at the other end; copy: the program copies this, nothing is pressed; done: what to say then
    }, …
  ],
  menu: { id, x, y, items },        // x and y in px of the page; items as in the row; null: none is open
}
```

When nothing but the number has changed it sends `{ n, same: true }`.

The first button is the one that is meant; the program puts it where it has it. Every dialog can be left with Escape: `close`. An entry of a menu may have a `shortcut`, the keys as somebody reads them.

Besides those of the row a form has the fields `note` (words that change: they are its value), `keys` (`groups: [{ text, rows: [{ text, keys }] }]`) `picture` (its value is the name of a picture; `max`: how high it may be) and `date` (a day as `2027-01-31` or empty; `none`: what no day is called). An option of a `pick` may have a `group`, a `detail` and an `icon`. The tiles of the browser of the pictures may have `links: [{ key, text }]` below them instead of a `detail` (what a provider asks for): `press` with the key as `part`.

The program says `dialog` with one JSON object, with `n` as in the row:

| `do` | With | The page |
| --- | --- | --- |
| `press` | `id`, `key` of a button; of a block also `part` and `item` | does what a press does; the dialog may stay |
| `fill` | `id`, `key`, `value`, `moving` | sets a field, or a block |
| `more` | `id`, `key` | gets more tiles |
| `close` | `id` of a dialog or the menu | the dialog is answered with no; the menu is gone |
| `choose` | `id` of the menu, `at` | as in the row |

`files` comes with a list of `File` while a dialog with `drops` is open: they were dropped or pasted there.

While something is open here `off` is true in the column and the foot. What nobody can draw from a description stays a dialog of the page: `D.dialog.show({ page: true })`; the editor has none at the moment. It would not be in the list, and it can lie below one that is.

**Another dialog:** made with `D.dialog.show` out of `D.ui.*`, headings and hints it describes itself. Words that change are a `D.ui.note`. One made of blocks says so: `D.dialog.show({ blocks(), pressed(key, part, item) })`. A dialog with a script of its own (`js/dt-media.js`, `js/share.js`, `js/movepicker.js`, `js/dt-fonts-more.js`) describes itself with `D.dialogs.add`. A question is `MatUi.confirm` or `MatUi.prompt`. `tests/e2e/dialogs-check.js` compares what is described with what is there.

## The view of a print

`native` has `print`: the program draws the bar above the sheets (`_Print.cshtml`, `js/output.js`). The page hides its bar and its messages and sends `print`:

```js
{
  n: 17, state: 'rendering',        // loading, rendering, ready, error
  title: 'Sommerfest', meta: '2 Seiten · 210 × 148 mm',
  status: 'Bereit', progress: 0.4,  // null: nothing is under way
  warnings: null,                   // { title, lines }
  error: null,                      // why there is nothing to see
  buttons: [{ key, text, icon, main, off }, …],   // print, pdf, download
}
```

The program says `print` with `{ n, do: 'press', key }`. The way back is the one of its title bar, as before.

## What the program does with the page besides

A field for files that a script presses (`input.click()`) opens the window of the program on every system: a browser opens its own only after a press in the page, and that press is often in the window.

`desktop.js` saves files, chooses files and prints where the browser of the system cannot, and saves before the window closes (`DtDesigner.save.flush()`, then `DtDesigner.save.leaveTo(address)`). These two functions keep their names.
