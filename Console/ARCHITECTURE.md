# Gem Life UI Architecture

## Purpose

For current naming, implementation conventions, verification commands and
known boundaries, see [UI standards](UI_STANDARDS.md). The focused accessibility,
responsive, local-access and performance guides are linked there.

The Console is the React and TypeScript client for developing and verifying the GemsForgeAPI. Milestone 3 establishes reusable Gem Life interface foundations in this repository without creating a sibling copy. It remains device-local; account access and remote distribution are not implemented.

## Application boundary

### The shared engine (#780)

`packages/engine` holds what any Gem Life app needs to show the owner's data the same way:
the HTTP client and sign-in, the queries, the table kit, page blocks, dashboard cards, the
menu bar summary and the workspace stylesheets. The Console keeps its shell, its routes and
its own screens in `src`.

- **Import:** by file, as `@gemsforge/engine/<path under src>`. There is no index file, so a
  screen still loads only what it uses.
- **Boundary:** the engine never imports an app. `packages/engine/src/boundary.test.ts` fails
  if a file reaches outside the package, so anything an app must supply comes in as a prop.
- **A page's contents:** `PageBlocks` draws the blocks, the pages inside and the pages that
  link here. The app draws the title and the frame around it.
- **Short paths:** `features/…`, `data/…`, `table-kit/…` and `api.ts` below may be in either
  place; the lists in `packages/engine/README.md` say which moved.

**Example:** `import { PageBlocks } from "@gemsforge/engine/features/workspace/PageBlocks";`

### Two apps on one hub (#675)

The Console (`src`) and the avatar app (`avatar`) are built together and served together, on
the same API and sign-in. Neither imports the other. Both draw a workspace page with `PageBlocks`.

| App        | Address in the packaged app | On the dev server | Holds                                               |
| ---------- | --------------------------- | ----------------- | --------------------------------------------------- |
| Console    | `/app/`                     | `/`               | Tables, views, pages and settings                   |
| Avatar app | `/app/avatar/`              | `/avatar/`        | My Space, Create My Gem, Health and Wellness, Pages |

- **Build:** `npm run build` writes both. `vite/avatarApp.ts` places the avatar app and serves
  its addresses in development; `GemLifeAssetRoutes.swift` does it in the packaged app.
- **From one app to the other:** `features/apps/` opens the same address in the other app and
  carries the navigation state across. The Console's old `/my-space`, `/my-gem` and
  `/health-wellness` open the avatar app. An address the avatar app doesn't have opens in the
  Console, so a room's objects can link anywhere.
- **An edit in one shows in the other:** `data/hubRefresh.ts` reads shown data again every 10
  seconds while the window is visible, when it comes to the front, and after the app's own save.
  It waits while the owner is typing or a save is running.
- **A room is a page:** `avatar/src/screens/avatarScreens.ts` lists each screen's blocks. Nothing is
  saved until **Arrange**, which makes a Dashboard page with the same blocks and marks it with the
  cover `gem-life/<screen>`. **Use the original layout** removes the mark and keeps the page.
- **Avatar blocks:** a `Metric` block with `props.avatar`, such as `room`. The avatar app draws it;
  the Console shows its name and a link, and can move, size or delete it.
- **To add a screen:** add it to `avatarScreens.ts`. To add a block, name it in the engine's
  `features/workspace/avatarBlocks.tsx` and draw it in `avatar/src/screens/avatarAppBlocks.tsx`.

**Example:** `{ "kind": "Metric", "props": { "avatar": "room", "grid": { "width": 9 } } }`

### React route ownership

`src/routes/AppRoutes.tsx` declares exact routes rather than copying the current
URL into component state. `AppShell` and its navigation remain mounted; only the
active feature requests its records. Home is `/`; `/domains` lists domains and
`/domains/:domainID` loads their pages. `/forgekeeper` shows roots, with children
at `/forgekeeper/:pageID/children`. Developer routes are `/local-databases` and
`/schema-builder`.

**Page and view addresses (#668):** `/v/:viewId` opens a saved view of a table and
`/p/:pageId` opens a workspace page. Every table uses the same two routes, so a new
table needs no new route.

- **Old addresses:** `/education`, `/employment`, `/addresses`, `/transactions`,
  `/expenses`, `/gemhues` and `/schema/:tableName` redirect to the table's opening
  view and keep the rest of the path, the query and the hash. Example:
  `/education/record/EDU-1` becomes `/v/<view ID>/record/EDU-1`.
- **A table with no saved view:** the redirect saves its first view once, a Gallery.
  If views can't be read or saved, the table still opens at its old address.
- **Changing layout:** moves to that layout's view address in place
  (`features/workspace/viewAddress.ts`), so Back returns to the previous page.
- **One source of addresses:** `features/workspace/workspaceTargets.ts` turns
  tables, views and pages into paths, titles and icons for the sidebar, breadcrumb,
  search and recent list.

**Saved views (#667):** a Board, Calendar or Timeline, and every view set up in View
settings, opens in `features/workspace/SavedViewScreen.tsx`. A table's own Table, List
and Gallery keep their screen. `drawsFromRows` in `workspaceTargets.ts` decides.

- **Data:** `data/viewQueries.ts` reads `/views/:viewID/rows`, a page at a time.
- **Settings:** `ViewSettingsDialog.tsx` creates, changes and deletes a view.
  `viewSettings.ts` holds the rules without React: matching columns, filters, and
  reading and writing the saved configuration.
- **Drawing:** `table-kit/layouts.tsx` draws Board, Calendar, Timeline and cards.
- **Address:** the month and the search are in the query
  (`/v/<view ID>?day=2027-01-01`), so Back from a record returns to the same place.
- **Records:** open at their own table's address, never under the view's.

**Page editor (#701):** `/p/:pageId` writes with `@gemsforge/editor`.

- **Where it lives:** the shared package is built and tested in
  [GemsForge/ui](https://github.com/GemsForge/ui/tree/master/packages/editor) (#872), with its demo page.
  The Console installs its release file from `vendor/gemsforge/`, so `npm ci` needs no registry token.
- **Fixing or updating it:** change it in GemsForge/ui, then follow
  [Updating the editor](#updating-the-shared-block-editor).
- **Gem Life's side:** `features/workspace/gemLifeEditor.ts` loads, saves and uploads
  through `api.ts`, and keeps each block's API ID and version. `workspace-shell.css` sets
  the editor's colours and sizes from the Gem Life tokens.
- **Columns and sizes (#703):** both belong to the package. `layout.ts` changes them,
  `gridSize.ts` reads and writes `props.grid`, and `ResizeHandles.tsx` is the dragging.
- **Canvas (#704):** also the package's. `canvasPlace.ts` is the geometry, `canvas.ts` places and
  joins items, and `CanvasView.tsx` pans and zooms. `gemLifeEditor.ts` changes the two block IDs
  inside an arrow with every other ID, so an arrow to a block added in the same visit stays joined.
- **Unsaved words:** if a page closes before its last change could be saved, the words
  stay in memory and come back when the page is opened again, until the app is
  reloaded. The browser asks before leaving while any are left.

**Connected pages (#702):** a page can show views, link to pages and notebooks, and mention
pages. The storage is in [Workspace schema](../docs/Workspace.md#routes).

- **Blocks from outside:** `workspaceBlocks.tsx` hands View, PageLink, Notebook and the
  dashboard cards to the editor through `appBlocks`. `LinkedBlocks.tsx` draws the first three.
- **Mentions:** `usePageMentions.ts` gives the editor the pages to offer after `@` through its
  `mentions` prop. The package stores a page ID and a label, and never asks what a page is.
- **Records in a view:** `ViewRecords.tsx` draws a view's records for both `/v/:viewId` and a
  View block, so they can't drift apart.
- **Record pages:** `WireframeRecordBody.tsx` opens a record's text with
  `recordEditorAdapter`, which turns Markdown into blocks (`markdownBlocks.ts`) and makes the
  record's page on the first edit. See [Record page bodies](../docs/Record-Bodies.md).

**Dashboard cards (#674):** `features/dashboard-cards/` draws the 13 cards of the dashboard
formula. The card reference is in [UI_STANDARDS.md](UI_STANDARDS.md#dashboard-cards).

- **Storage:** a card is a `Metric` block. `props.card` names its kind, `props` holds its
  question, size and fields, and the block's `viewID` is the view it reads.
- **In the editor:** `cardBlocks.tsx` hands the cards to the page editor through its
  `appBlocks` prop, so the editor package knows nothing about Gem Life.
- **Data:** `cardData.ts` turns a view's rows into a card without React, and `cardAnswer.ts` does it from
  a card's settings, for a page and the menu bar alike. `data/viewQueries.ts` reads up to 1,000 rows,
  and asks the API for a tile's totals.
- **Drawing:** `DashboardCard.tsx` only draws, so the widget host (#677) can use it at its own
  sizes. `/cards-demo.html` shows every card on the dev server without the API.

**Mac menu bar (#677):** `features/menu-bar/` answers the native host's menu bar item.

- **Summary:** `menuBarSummary.ts` reads the chosen Dashboard page's cards through the same queries and
  `cardAnswer.ts`, so the menu shows the dashboard's numbers.
- **Link:** `MenuBarLink.tsx` is mounted only in the Mac app, inside the signed-in workspace. It draws nothing.
  Messages are in the [host README](../GemLifeHost/README.md#bridge-boundary).
- **Log:** opens a table's address with `newRecord` in the navigation state, which opens New record once.

**Flexible relations (#700):** `features/workspace/RecordRelations.tsx` shows a record's
links in the inspector and on its page, and adds **+ Relation** to a table's toolbar.

- **Dialogs:** `RelationDialogs.tsx` holds create, settings and the record picker.
- **Data:** `data/relationQueries.ts`. One change refreshes both sides, so a link made on a
  course shows on the job at once.

**Databases map (`/databases-map`, #673):** `features/databases-map/` draws `GET /schema-map`
as a Map, a Table list and a Fields tab, with the relationships to review beside them.

- **Layout:** `schemaMapLayout.ts` places linked tables side by side. Boxes the owner moves are
  kept in this browser under `gemsforge:databases-map`, by table ID, so each hub has its own.
- **Lines:** SVG drawn with the workspace's tokens, with no diagram library. Lines are hidden
  from screen readers; the panel and the other two tabs list the same links as text.
- **Building:** + Field and + Table are in `SchemaDialogs.tsx`; + Relation reuses
  `CreateRelationDialog`. Each shows a preview, and nothing changes until it is confirmed.
- **Fresh data:** `data/schemaMapQueries.ts` waits for `/tables`, which registers new tables,
  and reads the map again each time it opens.

Hub-owned custom SQL tables with a stable primary key and text `HubID` column
can be registered as `/schema/:tableName` Table Kit pages. New tables created
in the Schema Builder receive server-managed `ID`, `HubID`, and required text
`Title` columns. Existing table schemas remain unchanged and their pages use
the table's existing display property. New tables are registered after creation;
existing tables are added from Live Schema.

**Shell data (#668):** spaces, pages, sidebar pins and views come from `/spaces`,
`/pages`, `/sidebar-pins` and `/views` through `data/workspaceQueries.ts`. The
collapsed state, closed groups and recent items are per-device preferences in
`localStorage` (`gemsforge:sidebar-*`); recent items hold page and view IDs, never record
content.

**Life areas (#699):** the sidebar groups tables by Domain and then by life area,
read from `/domains`, `/life-areas` and the `/tables` registry
(`features/workspace/lifeAreaGroups.ts`); no group list lives in the code. A
table with no area, or an archived one, shows under "No area yet". Collection
pages take their domain bar and hue from the same area through
`useCollectionArea`. `/life-areas` (`features/life-areas/LifeAreasView.tsx`) adds,
renames, reorders (Move up and Move down buttons), archives and restores areas,
and sets each table's and budget category's area. An area's `HueToken` names a
`--gem-area-*` colour in `styles.css`.

**Budget (`/budget`, #846):** `features/budget/` shows one month at a time (`?month=YYYY-MM`) and one category with `&category=`. Narrow cards sit beside wide ones in `BudgetCards.tsx`. `budgetMath.ts` holds
the words and alert steps; the API adds up the amounts. See `docs/Budget.md`.

**Places (`/places`, #709):** `features/places/` draws the tree, a page per place, the floor
plan with its pins and the Home Inventory location match. `packages/engine/src/data/placeQueries.ts`
owns the data. Things are linked with the usual relation picker, and `isPlacesTable` in
`workspaceTargets.ts` sends every link to a place to its own page instead of a table screen.
`FloorPlan.tsx` saves pins one at a time, so quick key presses don't collide in SQLite.

**Create My Gem (avatar app, `/my-gem`, #621):** a bespoke block, an exception to the table
workspace, because a live 3D avatar is not a table. `avatar/src/features/my-gem/AvatarViewer`
wraps `<model-viewer>` (`@google/model-viewer`, loaded only on this screen). Its
outfits, files and framing come from the avatar manifest,
`public/gem-life/avatar/avatar.json` (#627), which follows
`schemas/gem-life/avatar.schema.json`; `avatarManifest.ts` reads and checks it.
Paths in the manifest are relative to the app's base path. To add an outfit, put
its GLB and still in the folder and add an entry, with no code change. The
still shows while loading, without WebGL and on load errors. Auto-spin follows
the manifest and is always off under reduced motion. Rooms stay rendered images
(owner decision, 16 Dec 2026). The shipped files are CC0 placeholders. The owner's
own avatar lives in a local folder named by `GEM_LIFE_AVATAR_DIRECTORY` (#763), whose
files the API and `vite/localAvatar.ts` serve in place of the shipped ones. A room
that names an outfit the avatar doesn't have shows its default outfit.

Beside the avatar are five of the survey's sections (#632). Their questions come
from `schemas/gem-life/profile/questions.json` at build time, so the survey and the
screen can't differ. `useProfileDraft` keeps unsaved answers and saves them:

| Section                                                              | Saved to                            |
| -------------------------------------------------------------------- | ----------------------------------- |
| Your look                                                            | `PUT /gem-look`                     |
| You, Culture & heritage, Priorities & aspirations, Home & companions | `PUT /gem-profile`                  |
| The companion list                                                   | `/gem-companions`, one request each |

- **Saving:** moving to another section saves, and so does **Save**. Look and facts
  are separate requests, so one can fail without losing the other.
- **Kept as they are:** the health and privacy answers have no screen here and are
  sent back unchanged.
- **Outfits** are for trying on; the profile has no field for a chosen outfit.
- **A new look on the model** needs a new render. The page says so when the
  manifest's `built_for_look` differs from the saved look.

**Rooms (avatar app, `/my-space`, #630):** a room is a picture with real links over it, and
every link opens an existing route. `avatar/src/features/gem-life/` holds the shared parts:
`scene.ts` reads a room's files, `SceneStage` draws the picture, the phone chips
and the List view. Each room's files are in `public/gem-life/<room>/`:

- `scene.json` names the pictures, the objects, what each opens and the outfit.
  Tab follows the order of its `objects`.
- `hotspots.json` places each object on the desktop and phone pictures.
- **An object can open one of your places (#709):** `withPlaces` in `scene.ts` swaps its action
  for the place that names it. If places can't be read, the room works as before.
- **To change a room's pictures:** put the new PNG or WebP files in the same
  folder, update `backgrounds` in `scene.json` (path, type, size) and replace
  `hotspots.json` with the one exported for that render. No code changes.
- **Your Gem in the room (#776):** an outfit's `room_pictures` in the avatar manifest
  are transparent pictures the size of the background, drawn over it, so their light,
  shadow and mirror reflection match. Remake them when the background changes. An
  outfit without them shows its still, placed by `.gem-room-avatar`.
- **Names:** an object shows its icon, and its name on hover and focus, when the
  picture is under 860 px wide or its area is under 7% of the picture. Keep areas at
  least 44 px and apart from each other when the picture is 680 px wide.
- **An object the phone picture leaves out** keeps its chip under the picture.
- A new room also needs a screen in `avatarScreens.ts` and an entry in `sceneRoutes`.

My Space's Today panel reads the same query hooks as the Workspace and stores
nothing of its own.

**Live panels (My Space, #836):** three blocks draw the HUD's widgets from existing records.

- **Focus** shows the first record of a saved view, in that view's own sort.
- **Moodlets** show a chip while its saved view has a record. **Only today's records** uses the
  view's date field, because a saved view has no "is today" filter. A view that can't be read is
  named as unread, never shown as a chip.
- **Your numbers** shows today's wellness numbers and targets, with the same reader as Health and Wellness.
- **Settings:** `features/gem-life/hudSettings.ts` reads and writes the widget in the block's `props.hud`,
  in the shape of `hud.schema.json`. They are offered only where the page saves (`screens/arranging.ts`).
- **A room arranged before #836** keeps its blocks. Add the new ones from its block menu.

**Example:** `{ "avatar": "focus", "hud": { "type": "focus", "id": "focus", "title": "Focus", "binding": { "table": "SampleGoals", "view_id": "view-focus" } } }`

**Health and Wellness (avatar app, `/health-wellness`, #633):** the log and the targets are one
ordinary Schema Builder table, `WellnessLog`, read and written through the same
`/schema-builder/tables` routes as the Workspace. The API has no code for it. The
screen creates the table only after the owner previews and confirms it.

| Column      | Holds                                                  |
| ----------- | ------------------------------------------------------ |
| `Title`     | what was measured, such as Water                       |
| `EntryDate` | the day, `YYYY-MM-DD`; for a target, the day it starts |
| `Quantity`  | the number                                             |
| `Unit`      | its unit, such as cups                                 |
| `Source`    | `measured`, `you-logged` or `your-target`              |

- **Adding up:** only what the owner logged for Water, Steps, Movement or Sleep, and
  only in the same unit. Other numbers keep their own line; units aren't converted.
- **Targets:** the newest one that has started counts. Older ones stay as history.
- **No scores:** the screen shows the numbers and their sources, never a percentage.

Use router links for web navigation. Direct links and history navigation use the
same query keys. Unknown paths/IDs show not-found; pending requests and failures
have loading/retry states. Screen render failures are caught inside `AppShell`.
Native navigation remains a separate bridge concern. Vite serves HTML navigation
requests locally while proxying API fetches on the same paths. Production hosting
must likewise serve index.html for React route requests, not API JSON.

```text
SwiftUI native shell
└── WKWebView
    └── React + TypeScript Gem Life UI
        ├── reusable UI components
        ├── feature screens
        └── API/query layer
```

SwiftUI owns native capabilities: application lifecycle, native navigation, permissions, file selection, sharing, and platform-specific services. React owns Gem Life screens, web-side navigation, responsive layouts, forms, tables, and API presentation.

The two layers communicate through an explicit typed bridge. React must not reach directly into SwiftUI implementation details, and SwiftUI must not duplicate the React feature interface.

## Repository boundary

The implementation remains in the existing `GemsForgeAPI` repository:

```text
Console/
├── packages/
│   └── ui/              private @gemsforge/ui-tamagui workspace package
├── vendor/gemsforge/    released @gemsforge packages, such as the block editor
├── src/
│   ├── components/       Console-specific composition and legacy adapters
│   ├── features/         feature-specific screens
│   ├── hooks/            reusable state and workflow hooks
│   ├── data/             API client and query hooks
│   ├── routes/           React navigation
│   └── bridge/           SwiftUI/React messages
└── ARCHITECTURE.md
```

The SwiftUI host will be added to the same repository and must not be implemented as a copied sibling project.

## Updating the shared block editor

1. **Download the new version and check it**, from `Console/vendor/gemsforge/`:
   ```sh
   gh release download @gemsforge/editor@0.2.0 --repo GemsForge/ui
   shasum -a 256 -c gemsforge-editor-0.2.0.tgz.sha256
   ```
2. **Install it**, from `Console/`: `npm install ./vendor/gemsforge/gemsforge-editor-0.2.0.tgz`.
3. **Remove** the old version's file and the `.sha256` file, then run the usual checks.

**Example:** the numbers above are for a move from 0.1.0 to 0.2.0.

## State ownership

`useSchemaBuilder` owns a reducer for drafts, preview approvals, revisions, busy
state, and creation errors. Edits invalidate approval; preview responses for an
older revision are discarded. Import and creation handlers also check approval
instead of relying only on disabled buttons. `useLocalDatabaseForm` clears
confirmation when the filename/profile changes. `useAttachmentWorkflow` owns
picker, upload, removal, errors, and an operation lock; picker cancellation is a
no-op. Views only render those hooks and forward user actions.

### Server data conventions

`packages/engine/src/api.ts` owns HTTP transport. JSON, upload, and binary requests preserve
HTTP status in `APIError`; status 0 means the local API could not be reached.
Cancellation is propagated without replacing it with a connection error.
Never put credentials in this client or persist personal query data to storage.

`packages/engine/src/data` owns list/detail query keys, cancellation signals, loading/error
state, and mutations. Detail keys include the record ID so selecting another
record cannot replace the current selection with a late response. Use
`QueryFeedback` for initial loading and retryable failures. Query results, not
copied component state, are the source of truth for server records.

Successful attachment mutations update detail caches and invalidate their list;
page edits invalidate all page scopes; table creation and CSV imports invalidate
live-schema inspection. Mutations are never automatically retried. Reads are
fresh for 30 seconds and retry once except HTTP 4xx failures. Binary file preview
URLs remain viewer-owned and are revoked on change/unmount.
These patterns follow [TanStack mutation invalidation guidance](https://tanstack.com/query/latest/docs/framework/react/guides/invalidations-from-mutations).

**Table titles and icons (#710):** a table's title and icon live only in the
table registry. `packages/engine/src/data/tableRegistryQueries.ts` reads them from `GET /tables`
and saves them with `PATCH /tables/:id`, finding a table's row through its
Console alias (`ExpenseTransaction` → `Transactions`). A view's `WorkspaceState`
keeps view settings only. The `title` and `tableIcon` keys in views saved
before #710 are never read for display or changed: the collection view carries
them forward with `titleSavedAt` and `tableIconSavedAt`, so `workspace-move` can
still copy the owner's latest choice into the registry. A table with no
registry row shows its Console title and can't be renamed.

**Example:** renaming the Expense Tracker to "Spending" sends
`PATCH /tables/<Transactions TableID>` with `{"title":"Spending"}`; the page
header, the sidebar and the Home card all read "Spending" from the `["tables"]` query.

- SwiftUI state: native navigation, permissions, file pickers, lifecycle, and native session concerns.
- React local state: temporary form values, selected records, open dialogs, filters, and view-only state.
- Custom hooks: related state and workflows such as schema building, database creation, and file upload.
- `useReducer`: workflows with multiple related transitions.
- API/query layer: server data, loading, errors, caching, invalidation, and mutations.
- Redux Toolkit: deferred until offline queues or cross-feature workflows demonstrate a need for centralized client state.

## Component rules

The Tamagui source of truth is `packages/ui/src/design-system/tamagui.config.ts`; the
semantic role and layout contract is documented in
[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). It defines the existing Gem Life palette,
system-font typography, semantic spacing
(`gemCompact`, `gemControl`, `gemSection`, `gemPage`), and control/card radii.
The provider's base theme is dark; `AppShell` applies the light workspace theme
to signed-in routes, and auth pages use the same light theme.
Responsive thresholds are compact 640px, tablet 900px, desktop 1200px; the
reduced-motion media key supports user motion preferences. Prefer semantic
tokens in shared primitives instead of adding one-off visual constants.

Feature screens compose shared components rather than rebuilding markup and styling. Shared components should expose behavior and semantic intent through typed props, preserve accessibility, and receive visual styling from the Gem Life design tokens.

The maintained shared component inventory lives in `Console/packages/ui` and
is imported through `@gemsforge/ui-tamagui`:

- `GemButton` — semantic primary and secondary actions.
- `GemField` — labelled text inputs with a stable accessible association.
- `GemCard` — reusable Gem Life surface for grouped content.
- `GemSectionHeader` — consistent page headings with optional trailing status or actions.
- `GemStatusPill` — compact success, warning, danger, and default states.
- `GemEmptyState` and `GemLoadingState` — consistent unavailable and in-flight states.
- Retired table/list/card renderers remain in `Console/src/components/ui` until
  their app-specific pagination and collection behavior is removed.

Feature-specific controls such as `AttachmentControl` remain outside the shared
primitive folder because they own API behavior. They should compose the shared
primitives as they are expanded.

## Navigation ownership

SwiftUI owns native destinations and deep-link entry points. React owns navigation within the Gem Life web application. Route values and bridge messages should use stable identifiers rather than passing complete database models between layers.

## API boundary

React communicates with Vapor through the typed API client. Components should not construct raw request URLs or duplicate response parsing. Query hooks own server-state behavior; feature components consume typed results and render loading, empty, error, and success states.

## Native bridge boundary

The native host registers one `gemLife` WebKit message handler. React sends a
typed envelope through `Console/packages/engine/src/bridge/index.ts`, and SwiftUI decodes the
same message types in `GemLifeHost/GemLifeBridge.swift`. Messages use stable
identifiers and optional string payloads for navigation, file/image requests,
local-file results, sharing, session events, and native errors. The bridge
does not expose arbitrary filesystem paths or native implementation objects.

## Implementation sequence

1. Define architecture and boundaries.
2. Configure Tamagui tokens and themes.
3. Build reusable components.
4. Extract feature workflows into hooks.
5. Establish React navigation.
6. Add the API/query layer.
7. Add the SwiftUI host and typed bridge.
8. Connect Gem Life feature screens.
9. Add accessibility, responsive behavior, security, packaging, performance, tests, and documentation.
