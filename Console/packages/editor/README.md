# @gemsforge/editor

**What it is:** a page editor made of blocks, built on [Tiptap](https://tiptap.dev) (MIT). It has no Gem Life code in it: an app gives it a way to load, save and upload.

**Decided (owner, 22 Dec 2026, chat, recorded in [GemsForge/GemsForgeAPI#701](https://github.com/GemsForge/GemsForgeAPI/issues/701)):** build on Tiptap instead of the browser's own editing.

## Use it

```tsx
import { BlockEditor, createMemoryAdapter } from "@gemsforge/editor";
import "@gemsforge/editor/editor.css";

const adapter = createMemoryAdapter([
  { id: "1", parentID: null, kind: "Text", content: { text: "Sow the beans" }, props: {} },
]);

<BlockEditor adapter={adapter} label="Page content" />;
```

**Keep the adapter stable:** create it once for each page. A new adapter object loads the page again.

**Try it:** run `npm run dev` in `Console` and open `/editor-demo.html`. It needs no API.

## Adapter

| Method                   | Does                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `load()`                 | Returns the page's blocks. Siblings are in order.                                                                          |
| `apply(step)`            | Saves one step: `create`, `move`, `update` or `delete`. Throws `EditorConflictError` when the page changed somewhere else. |
| `wasSaved(step)`         | Optional. Asked before the next save after a step failed: was it saved, with only the answer lost?                         |
| `upload(file, kind)`     | Stores a file and returns its ID, name and size.                                                                           |
| `readFile(fileID)`       | Returns the file's bytes, for images and downloads.                                                                        |
| `keepDraft`, `takeDraft` | Optional. Holds words that couldn't be saved when the page closed.                                                         |
| `whileSaving(saving)`    | Optional. Tells the app a save is still running after the page closed.                                                     |

**Steps are safe one at a time:** a parent is created before what goes inside it, and blocks move out before their old parent is deleted. After a failure the editor continues from the step that failed.

**Example:** `{ type: "move", id: "b", place: { parentID: null, afterID: "a" } }`

## The app's own blocks

**What it is:** an app can add blocks that it draws itself, such as a dashboard card. The editor places, moves, copies, deletes and saves them, and never reads what is inside.

**How:** pass `appBlocks`, a stable object with five parts.

| Part                    | Does                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `matches(block)`        | Says whether a saved block is the app's. Any other unknown kind stays locked.               |
| `choices`               | What the slash menu offers after the editor's own blocks.                                   |
| `render(block, change)` | Draws the block. `change({ props })` saves new settings, and undo brings the old ones back. |
| `size(block)`           | `S`, `M` or `L`: how wide it is on a grid page.                                             |
| `text(block)`           | The words that stand for it where it can't be drawn.                                        |

**Example:** the Console's dashboard cards are in `packages/engine/src/features/dashboard-cards/cardBlocks.tsx`.

**Its buttons:** the editor gives buttons on the page its own plain look. A block that styles its own puts `data-own-buttons=""` on the element around them. **Example:** the avatar app's rooms.

## A page that is only shown

**How:** `isReadOnly` hides the page tools and the handles, and nothing on the page can be changed. Links and the app's own blocks still work. **Example:** the avatar app shows a room this way until the owner picks **Arrange**.

## A page that changes elsewhere

**How:** an adapter may have `onChangedElsewhere(listener)`, which calls `listener` when the page may have changed in another window and returns a way to stop. The editor loads the page again when nothing is being typed or saved, and keeps the cursor where it was.

## Columns and grid pages

**Columns:** `/` then **2 columns** or **3 columns** puts blocks side by side, up to 4. A row stacks when it has no room, by its own width and not the window's.

**Grid pages:** `layout="grid"` lays the page on 12 columns, 6 on a tablet and 1 on a phone. An `S` block takes 3 of 12, `M` 6 and `L` all of them; everything else starts at the full width.

**On a tablet:** a block narrower than 6 of 12 takes half the page, and any other takes all of it.

**Order:** blocks fill the rows in reading order, so the grid has no saved positions and the page reads the same on a phone.

| To                  | By mouse                          | By keyboard                                             |
| ------------------- | --------------------------------- | ------------------------------------------------------- |
| Move a block        | Drag its grip                     | Alt+Shift+↑ or ↓, which also goes in and out of columns |
| Resize on the grid  | Drag its bottom right corner      | **Width** and **Height** above the page                 |
| Resize a column     | Drag the line between two columns | **Column** above the page                               |
| Add, remove, select | **Block actions**                 | The same                                                |

**What is saved:** a row is a `Columns` block, and each column is a `Columns` block inside it.

- **A column's width:** `props.width`, of 12. When the widths don't add up to 12, the columns are even.
- **A block's size:** `props.grid`, `{ "width": 3 to 12, "height": 1 to 20 }`. Height is the least number of 3rem rows; a block grows when its words need more. An app must not use `props.grid` for anything else.

**Example:** `{ "kind": "Callout", "props": { "icon": "📌", "grid": { "width": 4, "height": 3 } } }`

## Canvas pages

**What it is:** `layout="canvas"` shows the same blocks as free items on a page that pans and zooms, with sticky notes and labelled arrows. Changing the layout changes no words, order or grid size.

| To                    | By mouse or finger                                       | By keyboard                                                      |
| --------------------- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| Move the canvas       | Drag the background, or scroll; Space and drag           | Arrow keys on the canvas                                         |
| Zoom, 25% to 200%     | Cmd or Ctrl and scroll, or pinch                         | `+`, `-`, and `0` to fit                                         |
| Move an item          | Drag its handle, or the edge of a note, callout or image | Escape, then arrow keys; Shift moves by 1                        |
| Resize an item        | Drag its corner                                          | **Width** and **Height**                                         |
| Join two items        | Drag the ring beside an item onto another                | **Connect to…**                                                  |
| Go to the next item   | Click it                                                 | Escape, then Alt and an arrow key                                |
| Add a note or a block | **Sticky note**, **Add block**, or double-click a space  | The same buttons                                                 |
| Delete an item        | **Block actions**                                        | Escape, then Delete                                              |
| Read it as text       | **List**                                                 | **List**, which also places, joins, labels and deletes the items |

**What is saved:**

- **A place:** `props.canvas`, `{ "x", "y", "width", "height"? }`, in pixels at 100%. An app must not use it for anything else. An item without one stands under the item before it.
- **A sticky note:** a `Note` block with `props.color`, one of eight names. The app gives each name its colour (see **Theme**).
- **An arrow:** an `Arrow` block with `props.from` and `props.to`, the IDs of two items, and its label in `content.text`. **An adapter that gives blocks its own IDs must change these two as well.**

**Rules:** deleting an item deletes its arrows in the same step, and one undo brings all of it back. An arrow to a missing item isn't drawn. On other pages an arrow is a line of words. The zoom and position aren't saved: a page opens fitted.

**Example:** `{ "kind": "Arrow", "content": { "text": "if it is level" }, "props": { "from": "b1", "to": "b2" } }`

## Mentions

**What it is:** `@` names another page inside a line. The block saves the page's ID with its name at the time, so the app can list which pages link to a page. The page shows the name it has now.

**How:** pass `mentions`, a stable object with five parts. Without it, `@` is just a character and a saved mention is kept as plain words.

| Part                  | Does                                                                             |
| --------------------- | -------------------------------------------------------------------------------- |
| `search(query)`       | Lists the pages to offer for the words after `@`, best first.                    |
| `title(pageID)`       | The page's name now, `null` when it's gone, or `undefined` while that's unknown. |
| `href(pageID)`        | The page's address.                                                              |
| `open(pageID)`        | Opens the page, after a click or Enter.                                          |
| `subscribe(listener)` | Calls the listener when a name may have changed, and returns how to stop.        |

**Example:** `{ "type": "mention", "pageId": "p1", "label": "Garden diary" }` in a block's `content.rich`.

## Colours

**What it is:** eight colours, by name, for words, for the background behind them, or for a whole block. The app decides what each name looks like, so another theme changes the colours without changing the page.

| To colour        | Use                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------- |
| The chosen words | **Text colour** (the coloured A) or **Highlight** (the A on a colour) above the page  |
| A whole block    | **Block actions**, then **Colour the whole block…** or **Highlight the whole block…** |
| Nothing any more | The first choice in the same list: **Default** or **None**                            |

**What is saved:**

- **On words:** a mark in `content.rich`, `{ "type": "textColor" | "highlight", "attrs": { "color": "blue" } }`.
- **On a block:** `props.textColor` and `props.highlight`, each a name. An app must not use them for anything else.

**Rules:** a name this version doesn't know looks plain and is kept. A code block takes no colours, and a sticky note has its own background, so it takes only a text colour.

**Example:** `{ "kind": "Text", "content": { "text": "Cover the peas" }, "props": { "highlight": "gold" } }`

## Code blocks

**What it is:** a `Code` block shows plain text as code, coloured for one of 191 languages by [lowlight](https://github.com/wooorm/lowlight) (MIT). The editor never runs it.

| To                   | By mouse                               | By keyboard                                                |
| -------------------- | -------------------------------------- | ---------------------------------------------------------- |
| Add one              | `/` then **Code**                      | ` ``` ` then space, or ` ```swift ` then space             |
| Choose the language  | The language's name above the code     | The same button, or **Block actions**, then type and Enter |
| Number the lines     | **Line numbers**                       | The same button                                            |
| Copy all of the code | **Copy**, which leaves the numbers out | The same button                                            |
| Move lines in or out |                                        | Tab, Shift+Tab                                             |
| Go on under the code | Click under it                         | Cmd or Ctrl+Enter, or ↓ at the end of the page             |
| Leave the editor     | Click elsewhere                        | Escape, then Tab                                           |

**What is saved:** the code in `content.text`, the language's ID in `props.language` (empty for plain text) and `props.lineNumbers`. Colours are never saved.

**Rules:** a language this version doesn't know keeps its name and shows as plain text. Each language's rules are downloaded the first time a page uses it, so a page without code downloads none. Code over 100,000 characters, or with an unbroken run of 2,000, stays plain.

**Example:** `{ "kind": "Code", "content": { "text": "let beds = 4" }, "props": { "language": "swift", "lineNumbers": true } }`

## Simple tables

**What it is:** a `SimpleTable` block is a small table of words inside the page. It isn't one of the app's data tables, so it has no sorting, filters or formulas.

| To                                    | By mouse                                                | By keyboard                                     |
| ------------------------------------- | ------------------------------------------------------- | ----------------------------------------------- |
| Add one                               | `/` then **Simple table**, or paste spreadsheet cells   | The same                                        |
| Add, move or remove a row or column   | **Rows and columns** above the page, while in the table | The same button                                 |
| Turn the header row or column on, off | **Rows and columns**, then **Header row** or **column** | The same button                                 |
| Go to the next or previous cell       | Click it                                                | Tab, Shift+Tab; Tab in the last cell adds a row |
| Choose several cells                  | Drag over them                                          | Shift and an arrow key, from the edge of a cell |
| Start a new line in a cell            |                                                         | Enter                                           |
| Go on under the table                 | Click under it                                          | Cmd or Ctrl+Enter, or ↓ at the end of the page  |
| Leave the editor                      | Click elsewhere                                         | Escape, then Tab                                |

**What is saved:** `content.rows`, rows of cells, each with `text` and, when formatted, `rich`, like a block's content. `content.text` holds the same words with a tab between cells. `props.headerRow` and `props.headerColumn` say which cells are headers.

**Rules:**

- **Wide tables:** a table with no room scrolls inside itself, and the page doesn't.
- **The last row and column stay.** Deleting the block removes the table.
- **Pasting:** cells pasted into a table fill it from the cursor on, and it grows when it needs to. Merged cells are split, and their words stay in the first one. A paste that makes a table of more than 2,000 cells, or more words than one block can save, is refused with a message.
- **Cells hold words only:** pasted paragraphs and lists become lines in the cell.

**Example:** `{ "kind": "SimpleTable", "content": { "text": "Seed\tDays\nBean\t60", "rows": [[{ "text": "Seed" }, { "text": "Days" }], [{ "text": "Bean" }, { "text": "60" }]] }, "props": { "headerRow": true, "headerColumn": false } }`

## Shortcuts

| Type or press                          | Does                                                 |
| -------------------------------------- | ---------------------------------------------------- |
| `#`, `##`, `###` then space            | Heading 1, 2 or 3                                    |
| `*`, `-` or `1.` then space            | Bulleted, dashed or numbered list                    |
| `>` then space, `[]` then space, `---` | Quote, to-do, divider                                |
| ` ``` ` then space                     | Code                                                 |
| `/`                                    | Block menu                                           |
| `@`                                    | Page menu, to mention a page                         |
| Enter on a selected mention            | Open its page                                        |
| Tab, Shift+Tab                         | Nest, un-nest; in a table, the next or previous cell |
| Alt+Shift+↑ or ↓                       | Move the block                                       |
| Cmd or Ctrl+Enter                      | Tick a to-do                                         |
| Escape, then Tab                       | Leave the page by keyboard                           |

**Without the shortcuts:** **Add block** and **Block actions** do the same by mouse, touch or screen reader.

## Theme

**How:** set these properties on any element around the editor. Each has a fallback, so none is required.

- **Colours:** `--block-editor-ink`, `-muted`, `-surface`, `-raised`, `-line`, `-accent`, `-danger`, `-shadow`.
- **Type:** `--block-editor-text-size`, `-caption-size`, `-heading-font`, `-heading-1-size`, `-heading-2-size`, `-heading-3-size`.
- **Highlights and sticky notes:** `--block-editor-highlight-<name>` for `mint`, `gold`, `blue`, `green`, `purple`, `orange`, `red` and `gray`.
- **Words:** `--block-editor-text-<name>` for the same eight names.
- **Code:** `--block-editor-code-bg`, `-code-text`, and `--block-editor-code-<piece>` for `comment`, `keyword`, `string`, `number`, `function`, `type`, `punctuation`, `added` and `removed`.
- **Layout:** `--block-editor-radius`, `--block-editor-canvas-height`, and `--block-editor-bar-top` for a page with a fixed header.

**Example:** `demo/night.css` is a dark theme, shown under **Second theme demo**. Keep every text colour readable on every highlight.

## Rules

- **Unknown kinds:** a block kind this version doesn't know is shown as a labelled box. It can be moved, cut, pasted or deleted, and saving never changes it, even with **Keep mine**. Pasted in another window, it arrives as plain words.
- **Unknown settings:** extra keys in `content` and `props`, and everything in `extra`, are handed back as they came.
- **Nesting:** list items, to-dos, quotes, toggles, callouts and columns hold other blocks. A block saved inside any other kind is shown right after it, and is saved there on the next edit.
- **Links:** only `http`, `https` and `mailto`.
- **Imports:** only Tiptap, React, lowlight with its highlight.js languages, and this folder. The Console's lint checks it.

## Files

| File                | Holds                                          |
| ------------------- | ---------------------------------------------- |
| `model.ts`          | The block type and its kinds                   |
| `appBlocks.ts`      | Blocks the app draws itself                    |
| `mentions.ts`       | What the app says about its pages              |
| `convert.ts`        | Blocks to a Tiptap document, and back          |
| `sync.ts`           | The steps between two versions of a page       |
| `saver.ts`          | When to save, retry or stop                    |
| `schema.ts`         | How each kind is drawn                         |
| `gridSize.ts`       | A block's size on a grid page                  |
| `layout.ts`         | Columns, and resizing by command               |
| `ResizeHandles.tsx` | Resizing by dragging, and the size buttons     |
| `canvasPlace.ts`    | Places, zoom and arrow lines on a canvas       |
| `canvas.ts`         | Placing, joining and deleting canvas items     |
| `CanvasView.tsx`    | The canvas: panning, zooming and dragging      |
| `CanvasTools.tsx`   | The page tools a canvas adds                   |
| `CanvasList.tsx`    | The canvas as a list                           |
| `commands.ts`       | Moving, nesting, splitting and changing blocks |
| `colours.ts`        | Coloured words and blocks                      |
| `codeBlock.ts`      | Code blocks: their buttons, keys and colours   |
| `simpleTable.ts`    | Simple tables: rows, columns, headers and keys |
| `pastedTables.ts`   | Reading tables and cells that are pasted       |
| `codeColours.ts`    | Which piece of code gets which colour          |
| `languages.ts`      | The code languages, and finding one by name    |
| `LanguageList.tsx`  | The list of languages                          |
| `menuPlace.ts`      | Where a menu opens in the window               |
| `session.ts`        | One open page: menu, uploads and dragging      |
| `BlockEditor.tsx`   | The toolbar, menus and messages                |
