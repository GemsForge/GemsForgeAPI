# Gem Life workspace wireframes

**What this is:** the screens of the approved workspace prototype, drawn as text so they can be read without opening it. Use it with the stories it names.

**Scope:** the Workspace: its shell, pages, tables, views and dashboards. The rooms (My Space, Create My Gem, Health and Wellness) keep [DESIGN-BRIEF.md](DESIGN-BRIEF.md).

**Source:** the [Gem Life workspace shell prototype](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N), read on 19 Dec 2026. Where this file and the prototype differ, the prototype wins; then update this file.

**Sample data:** every name and number is the prototype's synthetic sample data. Values in [brackets] are not logged yet.

## How to read the layouts

| Mark | Meaning |
|---|---|
| **`[Label]`** | A button |
| **`(Label)`** | A chip that jumps to a section |
| **`>` and `v`** | A closed and an open Space in the sidebar |
| **`[=]`** | The sidebar toggle |
| **`Cmd-K`** | The ⌘K command bar |
| **`+ ::`** | A block's add and drag handles |

## Decided and proposed

| Item | State | Where it is recorded |
|---|---|---|
| **Compact shell direction** | Decided by the owner, 18 Dec 2026: "Approve, split stories" | [#668](https://github.com/GemsForge/GemsForgeAPI/issues/668) Notes |
| **Two apps, one engine** | Decided by the owner, 18 Dec 2026 | [#664 decision comment](https://github.com/GemsForge/GemsForgeAPI/issues/664#issuecomment-7858036305) |
| **Read-only sharing** | Decided by the owner, 18 Dec 2026; waits for hosting | Same comment, and [#581](https://github.com/GemsForge/GemsForgeAPI/issues/581) |
| **Sizes** | From the compact density of `@gemsforge/ui-tamagui` | [#678](https://github.com/GemsForge/GemsForgeAPI/issues/678) |
| **Space colours** | Proposed tokens, not in the UI library yet | Prototype note "Drawn from your UI library" |

## Screen list

| # | Screen | Prototype artboard | Story |
|---|---|---|---|
| 1 | **Workspace shell, Table view** | [Workspace shell](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Main) | [#668](https://github.com/GemsForge/GemsForgeAPI/issues/668) |
| 2 | **Board view** | [Workspace shell](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Main) | #668 |
| 3 | **Command bar** | [Workspace shell](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Main) | #668 |
| 4 | **Dashboard page** | [Gem Life dashboard page](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Dashboard) | [#674](https://github.com/GemsForge/GemsForgeAPI/issues/674) |
| 5 | **Doc page built from blocks** | [Doc page](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Doc) | [#666](https://github.com/GemsForge/GemsForgeAPI/issues/666) |
| 6 | **Databases map** | [Databases map](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Map) | [#673](https://github.com/GemsForge/GemsForgeAPI/issues/673) |
| 7 | **Phone** | [Phone, widgets and sharing](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Surfaces) | #668 |
| 8 | **Widgets, menu bar and sharing** | [Phone, widgets and sharing](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Surfaces) | [#677](https://github.com/GemsForge/GemsForgeAPI/issues/677) |

**Not drawn here:** the [block catalogue](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Blocks), the [table and property catalogue](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Catalog), the [view schema](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Schema) and the [build order](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Waves) are reference sheets, not screens. Read them in the prototype.

## Chrome budget

**Purpose:** the makeover exists to get data near the top of the screen. These are the prototype's sizes at 1440 × 900.

| Part | Today | Wireframe |
|---|---|---|
| **Toolbar** | 60 px header, brand only | 44 px, with breadcrumb, ⌘K, New and page actions |
| **Sidebar** | 240 px wide, links on a 58 px pitch | 232 px wide, 32 px rows, collapses |
| **Page head** | About 230 px title block | 40 px page head and a 36 px view bar |
| **Inspector** | Not measured | 330 px |
| **Page padding** | Not measured | 24 px |
| **First data row** | y=600, 3 rows visible | About y=180, about 20 rows visible |

## Flows

**Getting around the workspace**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>Open Gem Life</b><br/>Mac app"]:::key --> B["<b>Sidebar</b><br/>Favourites, Spaces, Recent"]
  A --> C["<b>Command bar</b><br/>⌘K search and actions"]
  B --> X["<b>Generic routes</b><br/>/p/:pageId and /v/:viewId"]
  C --> X
  O["<b>Old collection link</b><br/>/education, /employment"]:::muted -- redirects --> X
  X --> D["<b>Page</b><br/>blocks: text, views, cards"]
  X --> E["<b>View</b><br/>Table, Board, Dashboard tabs"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** every page and view is reached from the sidebar or ⌘K through two generic routes; old collection links redirect.

**Two apps, one engine**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>Console</b><br/>workspace shell, story 668"] --> R["<b>Block renderer</b><br/>shared, story 666"]:::key
  B["<b>Avatar app</b><br/>rooms, story 675"] --> R
  R --> D["<b>Data and API</b><br/>Spaces, Pages, Blocks, Views"]
  D --> H[("<b>Your database</b><br/>GemLifeHost on your Mac")]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
```

**Caption:** the Console and the avatar app are separate shells over one block renderer, one API and one database.

## 1. Workspace shell, Table view

**Story:** #668. **Artboard:** [Workspace shell](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Main).

```text
+-----------------------------------------------------------------------------------------------------------------+
| [=]  Learning / Education                      [ Search or run      Cmd-K ]                      [+ New]  [...] |
+------------------------+----------------------------------------------------------------------------------------+
| Gem Life               | Education   Table, 12 records                                                          |
|                        | [Table] [Board] [Dashboard]                         [Filter] [Sort] [Density: compact] |
| FAVOURITES             +----------------------------------------------------------------------------------------+
|   Today                | Name                  Space    Status      Progress Next step            Linked        |
|   Education            | Intro to statistics   Learning Done        100%     Archive notes        Course notes  |
|   Applications         | Data modelling basics Learning In progress 60%      Finish module 4      Schema ideas  |
|                        | SwiftUI layouts       Learning In progress 45%      Rebuild sidebar demo Host app      |
| SPACES                 | Writing for the web   Learning Planned     0%       Pick a start date    Reading notes |
|   > Personal           | Spanish A2            Learning In progress 20%      Daily practice       Vocab list    |
|   v Learning           | Vapor deep dive       Learning In progress 50%      Auth chapter         API notes     |
|     Education    table | ... 12 records; about 20 rows fit at 1440 x 900                                        |
|     Reading notes page |                                                                                        |
|   v Career             |                                                                                        |
|     Applications table |                                                                                        |
|   > Home               |                                                                                        |
|   > Money              |                                                                                        |
|   > Services           |                                                                                        |
|                        |                                                                                        |
| RECENT                 |                                                                                        |
|   Weekly review        |                                                                                        |
|   Reading list         |                                                                                        |
|                        |                                                                                        |
| Trash                  |                                                                                        |
| Settings               |                                                                                        |
+------------------------+----------------------------------------------------------------------------------------+
```

- **Toolbar:** one 44 px row holds the sidebar toggle, breadcrumb, ⌘K, New and page actions. There is no brand-only header.
- **Sidebar:** Favourites, Spaces and Recent replace the fixed Home, My Space, Workspace, Domains and ForgeKeeper stack. Each item shows its kind: table, page or dash.
- **Page head:** the title sits inline with its meta line, then one view bar with the view tabs, Filter, Sort and Density.
- **First row:** the column header starts at about y=180.

## 2. Board view

**Story:** #668. **Artboard:** [Workspace shell](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Main), Board tab.

```text
+-----------------------------------------------------------------------------------------------------------------+
| [=]  Learning / Education                      [ Search or run      Cmd-K ]                      [+ New]  [...] |
+------------------------+----------------------------------------------------------------------------------------+
| Gem Life               | Education   Board, 12 records                                                          |
|                        | [Table] [Board] [Dashboard]                         [Filter] [Sort] [Density: compact] |
| FAVOURITES             +----------------------------------------------------------------------------------------+
|   Today                | Planned  3              In progress  6          Done  3                                |
|   Education            | +--------------------+  +--------------------+  +--------------------+                 |
|   Applications         | |Writing for the web |  |Data modelling      |  |Intro to statistics |                 |
|                        | |  Pick a start date |  |  Finish module 4   |  |  Archive notes     |                 |
| SPACES                 | +--------------------+  +--------------------+  +--------------------+                 |
|   > Personal           | +--------------------+  +--------------------+  +--------------------+                 |
|   v Learning           | |Personal finance    |  |SwiftUI layouts     |  |SQL window funcs    |                 |
|     Education    table | |  Enrol             |  |  Rebuild the demo  |  |  Add examples      |                 |
|     Reading notes page | +--------------------+  +--------------------+  +--------------------+                 |
|   v Career             | +--------------------+  +--------------------+  +--------------------+                 |
|     Applications table | |Project management  |  |Spanish A2          |  |Typography basics   |                 |
|   > Home               | |  Compare options   |  |  Daily practice    |  |  Share summary     |                 |
|   > Money              | +--------------------+  +--------------------+  +--------------------+                 |
|   > Services           |                           ... 3 more                                                   |
|                        |                                                                                        |
| RECENT                 |                                                                                        |
|   Weekly review        |                                                                                        |
|   Reading list         |                                                                                        |
|                        |                                                                                        |
| Trash                  |                                                                                        |
| Settings               |                                                                                        |
+------------------------+----------------------------------------------------------------------------------------+
```

- **Same shell:** only the area under the view bar changes.
- **Columns:** one per Status value, with its count. Each card shows the record name and its next step.
- **As built (#667):** a card shows its first four visible fields. Saved views sit under their table in the sidebar and in ⌘K instead of in tabs, because a view can read several tables.

## 3. Command bar

**Story:** #668. **Artboard:** [Workspace shell](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Main), opened with ⌘K or the toolbar search.

```text
+------------------------------------------------------------+
| Search: Jump to a page, table or action              [Esc] |
+------------------------------------------------------------+
| PAGES AND TABLES                                           |
|   Today                                           Personal |
|   Education                                Learning, table |
|   Applications                               Career, table |
| ACTIONS                                                    |
|   New record in Education                            Cmd-N |
|   Add a view block to this page                          / |
|   Pin this page to Favourites                        Cmd-D |
+------------------------------------------------------------+
```

- **Two groups:** pages and tables to jump to, then actions for the current page.
- **Ask Claude:** an optional entry that shows only when it is set up (#668 Plan update). The bar works fully without it.
- **Keyboard:** Esc closes it.

## 4. Dashboard page

**Story:** #674. **Artboard:** [Gem Life dashboard page](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Dashboard).

```text
+-----------------------------------------------------------------------------------------------------------------+
| [=]  Personal / Gem Life this week             [ Search or run      Cmd-K ]             [Share]  [+ New]  [...] |
+------------------------+----------------------------------------------------------------------------------------+
| Gem Life               | Gem Life this week   Dashboard page                                      [Edit layout] |
|                        | Short answer: 5 courses in progress, 1 stuck; eating out is near budget.               |
| FAVOURITES             | (Needs you) (Key numbers) (Budget) (Today) (Learning)                                  |
|   Gem Life this week   +----------------------------------------------------------------------------------------+
|   Databases map        | +-----------------------------+  +------------+ +------------+ +------------+          |
|   Money tables guide   | | What needs me?              |  | Courses    | | Study hrs  | | Spending   |          |
|   Education            | | 3 things wait on you        |  | 5          | | [hours]    | | [amount]   |          |
|                        | |                             |  | counted    | | you-logged | | measured   |          |
| SPACES                 | | 1 Approve the workspace     |  +------------+ +------------+ +------------+          |
|   Workspace docs       | |   schema        [Decision]  |  +---------------------------------------------------+ |
|   Personal             | | 2 Log study hours    [Log]  |  | Am I on budget this month?                        | |
|   Learning             | | 3 Review 3 relationship     |  | Groceries    [======----]                         | |
|   Career               | |   links           [Review]  |  | Eating out   [=========-]  near limit             | |
|   Home                 | |                             |  | Transport    [===-------]                         | |
|   Money                | | Source: owner notebook,     |  | Source: Expense Tracker                           | |
|   Services             | | GitHub                      |  +---------------------------------------------------+ |
|                        | |                             |                                                        |
| Trash                  | +-----------------------------+                                                        |
| Settings               | +---------------------------------------------------+  +-----------------------------+ |
|                        | | What happens today?                               |  | Which courses moved?        | |
|                        | | 8 AM      11 AM      2 PM      5 PM               |  | Data modelling   Moved      | |
|                        | |   | now                                           |  | Spanish A2       Stuck      | |
|                        | |   [Study block]  [Spanish]  [Pay bills]           |  | Design systems   Moved      | |
|                        | | Source: Calendar view of Tasks                    |  | Vapor deep dive  Slow       | |
|                        | +---------------------------------------------------+  +-----------------------------+ |
+------------------------+----------------------------------------------------------------------------------------+
```

- **A page, not a view:** a dashboard is a Page with the Dashboard layout. Its blocks sit on a 12-column grid.
- **Grid in the prototype:** "What needs me?" spans 5 columns beside the tile row and budget (7); the day timeline spans 7 beside the course status table (5).
- **Each section:** a question as its heading, one finding line, one card and its source.
- **Sources:** every number shows `counted`, `you-logged`, `measured` or `your-target`.
- **Built in #674:** the 13 cards, their settings, and a Document or Dashboard switch above the blocks. Dragging a corner to resize, and columns on any page, were built in #703.
- **Share:** the toolbar's Share button stays off until hosting exists (#581).

## 5. Doc page built from blocks

**Story:** #666. **Artboard:** [Doc page](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Doc).

```text
+-----------------------------------------------------------------------------------------------------------------+
| [=]  Workspace / Money tables guide            [ Search or run      Cmd-K ]             [Share]  [+ New]  [...] |
+------------------------+----------------------------------------------------------------------------------------+
| Gem Life               | Workspace docs, edited 18 Dec 2026, backlinks: 2                     ON THIS PAGE      |
|                        | Money tables guide                                                    How the tables   |
| FAVOURITES             |                                                                       connect          |
|   Gem Life this week   | + ::  How the Expense Tracker is put together ...                     Field reference  |
|   Databases map        | + ::  (i) Callout: MerchantCode is a link only.                       To review        |
|   Money tables guide   | + ::  How the tables connect            (Heading)                                      |
|   Education            | + ::  +-- Relation map block, Money space -----+                     BACKLINKS         |
|                        |       | Transactions --> BudgetCategories      |                      Databases map    |
| SPACES                 |       |              --> BudgetSubcategories   |                      Gem Life this    |
|   Workspace docs       |       +----------------------------------------+                      week             |
|   Personal             | + ::  /rel                                                                             |
|   Learning             |       +-- slash menu ----------+                                                       |
|   Career               |       | Writing: Heading, Text |                                                       |
|   Home                 |       | Data: Linked view,     |                                                       |
|   Money                |       |   Relation map, Metric |                                                       |
|   Services             |       | Dashboard: Tile row,   |                                                       |
|                        |       |   Meter, Status table  |                                                       |
| Trash                  |       +------------------------+                                                       |
| Settings               | + ::  Field reference                  (Heading)                                       |
|                        | + ::  Field | Type | Rule   (Record field block)                                       |
|                        | + ::  [ ] Make MerchantCode a Relation property                                        |
+------------------------+----------------------------------------------------------------------------------------+
```

- **Blocks:** every line is a block with add and drag handles. Typing `/` opens the block menu, grouped as Writing, Data and Dashboard.
- **Live blocks:** the relation map and the field table read from the tables; they are not pasted text.
- **Right rail:** the page outline and its backlinks.

### Canvas layout (#704)

**Not in the prototype:** the third choice beside Document and Dashboard. It has the same blocks, placed freely.

```text
| [Document] [Dashboard] [Canvas]                                                          |
| + Add block  Block actions  B I U S <> Link                                        Saved |
| - 100% +  Fit to page  List  Sticky note  [Gold v]  [Connect to... v]  Width  Height     |
| +--------------------------------------------------------------------------------------+ |
| |            # Moving the greenhouse              +------------------+                 | |
| |  +----------------------+                       | Borrow a trailer |                 | |
| |  | Measure the new spot |---- if it is level -->+------------------+                 | |
| |  +----------------------+                       | Lay the base     |                 | |
| +--------------------------------------------------------------------------------------+ |
```

- **Tools stay put:** the item tools sit beside the zoom, so choosing an item never moves the canvas.
- **List:** every item and connection as text, with its place, for the keyboard, a screen reader or a phone.
- **Phone:** opens fitted. One finger moves the canvas, two zoom, and an item moves by its handle.

## 6. Databases map

**Story:** #673. **Artboard:** [Databases map](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Map).

```text
+-----------------------------------------------------------------------------------------------------------------+
| [=]  Workspace / Databases map               [ Search or run      Cmd-K ]               [Share]  [+ New]  [...] |
+------------------------+----------------------------------------------------------------------------------------+
| Gem Life               | Databases map   Read from the DEV schema                                               |
|                        | [Map] [Table list] [Fields]  [Space: All]             [+ Field] [+ Relation] [+ Table] |
| FAVOURITES             +----------------------------------------------------------------------------------------+
|   Gem Life this week   | +--------------+     +------------------+                  RELATIONSHIPS TO REVIEW     |
|   Databases map        | | Transactions |====>| BudgetCategories |                                              |
|   Money tables guide   | | Expense      |     +------------------+                  Transactions -> Category,   |
|   Education            | | Tracker      |====>+--------------------+                  Subcategory       Shown   |
|                        | +--------------+     | BudgetSubcategories|                Transactions -> Merchants   |
| SPACES                 |        :             +--------------------+                  Link only                 |
|   Workspace docs       |        :....>+-----------+                                 Education, Employment       |
|   Personal             |              | Merchants |   + 10 more tables                -> Addresses  Link only   |
|   Learning             |              +-----------+                                 Services -> logo    Check   |
|   Career               |                                                                                        |
|   Home                 | ==== Relation property (shows in views)                    Selected: Transactions      |
|   Money                | .... Database link only                                    Links to 4 tables           |
|   Services             | Top colour of a box = its Space                            [Open the Money tables      |
|                        |                                                             guide]                     |
| Trash                  |                                                                                        |
| Settings               |                                                                                        |
+------------------------+----------------------------------------------------------------------------------------+
```

- **Three tabs:** Map, Table list and Fields, with a Space filter and a toggle that hides file links.
- **Two line styles:** a Relation property shows in views; a database link only does not. The difference is drawn, not left to colour.
- **Inspector:** lists relationships to review and the selected table's links. It is 330 px wide.
- **Build actions:** + Field, + Relation and + Table sit in the view bar.
- **As built (#673):** the panel is 288 px wide and moves below the map on narrow screens. It also has Move buttons, for touch and for anyone who can't drag. Boxes you move are remembered in that browser, not in the database, because storing them there would need a migration.

## 7. Phone

**Story:** #668 (first data row in view at 390 px). **Artboard:** [Phone, widgets and sharing](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Surfaces).

```text
+----------------------------------------+
| [=] Gem Life this week    [Search] [+] |
+----------------------------------------+
| (Needs you) (Numbers) (Budget) >       |
| Short answer: 5 courses in             |
| progress, 1 stuck; eating out is       |
| near budget.                           |
|                                        |
| What needs me?                         |
|  1 Approve the workspace schema        |
|  2 Log this week's study hours         |
|  3 Review 3 relationship links         |
|                                        |
| Am I on budget?                        |
|  Groceries   [======----]  62%         |
|  Eating out  [=========-]  91% !       |
|                                        |
| Which courses are stuck?               |
|  Spanish A2              x Stuck       |
+----------------------------------------+
```

- **One column:** the 12-column grid becomes 1 column, in the same section order.
- **Sidebar:** below 768 px it becomes a sheet opened from the toolbar (#668 Plan update).
- **Toolbar:** keeps the title, search and New.

## 8. Widgets, menu bar and sharing

**Story:** #677. **Artboard:** [Phone, widgets and sharing](https://claude.ai/artifact/GHwLGmm3YFz6xpBEYPLj7N#artboard-Surfaces).

```text
+----------------+  +--------------------+  +----------------------+  +---------------------+
| S: Meter       |  | M: Needs you       |  | L: Day timeline      |  | Menu bar: <> 3      |
| Eating out     |  | What needs me? 3   |  | 9 AM   Study block   |  | 3 things need you   |
| 91%            |  | 1 Approve schema   |  | 12 PM  Pay bills     |  | Next: Spanish, 3 PM |
| ! Near budget  |  | 2 Log study hours  |  | 3 PM   Spanish       |  | [Log] [Open]        |
+----------------+  +--------------------+  +----------------------+  +---------------------+
```

- **Widget sizes:** each dashboard block has S, M and L sizes. The prototype shows a Meter (S), Needs you (M) and a Day timeline (L).
- **Menu bar:** a count of things that need you, the next item, and Log and Open dashboard buttons.
- **As built (#677):** the menu bar item also shows when its numbers were read, the dashboard's name (a picker when there is more than one), and each line in its card's status colour. Widgets moved to #772: they need the host packaged as an app bundle.
- **Share sheet:** "Anyone with the link can view"; only the owner edits. It stays off until hosting exists (#581).

## Keeping this file current

- **When the prototype changes:** update the screen it changed and the "read on" date under Source.
- **When a story ships a screen:** keep the layout here until the shipped screen is accepted on `staging`, then link the catalog story or screenshot in the screen list.
