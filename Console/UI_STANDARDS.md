# Gem Life UI standards

This is the maintenance guide for the M3 UI foundations in the existing
GemsForgeAPI repository. Preserve the established data schema, IDs, taxonomy,
route contracts, visual palette, and native/web boundary when extending it.

## Documentation map

| Concern                                         | Source                                                 |
| ----------------------------------------------- | ------------------------------------------------------ |
| Canvas, tokens, layout, motion, component roles | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)                   |
| Architecture and state ownership                | [ARCHITECTURE.md](ARCHITECTURE.md)                     |
| Component API conventions                       | [COMPONENT_API.md](COMPONENT_API.md)                   |
| Labels, keyboard, focus, contrast               | [ACCESSIBILITY.md](ACCESSIBILITY.md)                   |
| Breakpoints and browser fixture                 | [RESPONSIVE_TESTING.md](RESPONSIVE_TESTING.md)         |
| Caching, pagination, bundle measurements        | [PERFORMANCE.md](PERFORMANCE.md)                       |
| Device-local session scope                      | [LOCAL_ACCESS.md](LOCAL_ACCESS.md)                     |
| Native security and production packaging        | [Host README](../GemLifeHost/README.md)                |
| Attachment lifecycle                            | [Attachment contract](../docs/Attachment-Lifecycle.md) |
| Commit types and push checks                    | [Commit policy](../docs/Commit-Policy.md)              |
| Issues, relationships, PRs, project Status      | [Issue workflow](../.github/ISSUE_WORKFLOW.md)         |

## Names and folders

Use PascalCase for React components and their `.tsx` files. Shared visual
primitives use the `Gem` prefix; feature screens use descriptive names ending
in `View`. Hooks start with `use` and describe behavior, such as
`useSchemaBuilder`, not the current page layout. Export typed props when they
are reusable. Tests sit beside the code as `.test.ts` or `.test.tsx`.

```text
Console/src/
├── api.ts                  HTTP transport and standardized APIError
├── types.ts                existing API request/response contracts
├── components/
│   ├── ui/                 visual primitives without API ownership
│   └── layout/             persistent application frame
├── features/               domains, life records, database/schema screens
├── hooks/                  drafts, approvals, uploads, local session, paging
├── data/                   query keys, server reads, mutations, invalidation
├── routes/                 exact URL routes and feature loading boundaries
├── bridge/                 typed messages and native picker adapter
├── design-system/          Tamagui tokens, fonts, themes, media keys
├── table-kit/              schema-driven tables, renderers, imports, and workspace contracts
└── test/                   test setup and synthetic visual fixture
```

Keep new features here rather than creating a duplicate sibling application.
Put server models/services/routes/migrations in Sources, not in the UI. SwiftUI
window, WebKit and native capability code belongs in GemLifeHost.

## Visual system

`packages/ui/src/design-system/tamagui.config.ts` is the token definition. It extends the
installed Tamagui configuration export `@tamagui/config/v5`. The complete
canvas, typography, spacing, sizing, layout, layering, motion, and component
contracts are documented in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

| Token                    | Role                                          |
| ------------------------ | --------------------------------------------- |
| gemCanvas                | Application background                        |
| gemPanel / gemPanelLight | Grouped surfaces and borders                  |
| gemInk / gemMuted        | Primary and secondary text                    |
| gemMint / gemMintDark    | Primary action and supporting surface         |
| gemGold                  | Reference/status accent                       |
| gemDanger                | Error emphasis; use readable contrasting text |

Semantic spacing is gemCompact 8, gemControl 12, gemSection 24, gemPage 32;
radii are gemControl 8 and gemCard 16. Typography uses Avenir Next
(`gemFontFamily` / `--gem-font-family`, falling back to Avenir, Inter, and the
system sans stack) for every surface: page titles, dialogs, system screens such
as sign-in, and body text. Do not introduce a serif or editorial face. Sizes
are 12/13/14/16/22/30px with matching line heights; body text defaults to
14px. Inter is a preferred local fallback, not a required remote download. Do not add one-off tokens without
checking whether an existing role fits.

`AppShell` is the persistent Console shell. Signed-in workspace routes use the
light canvas for navigation, collection, and inspector surfaces. Existing CSS
variables remain a compatibility layer and must map to the same semantic roles
until each feature migrates. Do not claim all legacy markup is already composed
of Tamagui primitives.

Use GemButton, GemField, GemCard, GemSectionHeader, GemStatusPill,
GemEmptyState, GemLoadingState, and the shared field controls for reusable
visual behavior. The field controls include text, date, select/status,
checkbox, switch, and search variants; preserve their labels, error states,
and keyboard behavior when composing a feature.

The schema-driven table workspace is the default for table-backed screens.
`src/features/workspace/AppShell.tsx` owns the shared shell. The
`WorkspaceSidebar.tsx` lists favourites, spaces, tables and recent items, the collection
renders records from schema and data, and the inspector renders semantic field
definitions. `packages/engine/src/table-kit`
owns table configuration, record contracts, property renderers, selection,
imports, and query/cache adapters. Feature code supplies schema metadata,
record mapping, query wiring, and mutation contracts; it must not duplicate the
workspace shell or inspector layout. A bespoke `*WireframeView.tsx` is an
explicit exception and must document which shared workspace behavior cannot
express the feature.

`GemDataTable` and the `GemRecord*--LEGACY` components remain compatibility
components for screens that have not migrated. Do not use them as a reason to
create another table-specific layout. AttachmentControl/FilePresentation own
feature behavior and compose the data layer rather than becoming generic
visual primitives.

## Dashboard cards

A card answers one question from one saved view. Type `/` on a page and choose a card, or its
question, under Dashboard. The formula picks the card from the question; if no row fits, use a
Status table.

| Question                         | Card         | Reads from the view                           | When empty                  |
| -------------------------------- | ------------ | --------------------------------------------- | --------------------------- |
| What needs me?                   | Needs you    | Status and reason, both optional              | Nothing needs you right now |
| Which moved, which are stuck?    | Status table | Status, and the fields the view shows         | Nothing here yet            |
| What are the key numbers?        | Tile row     | 1 to 6 tiles: a count, a sum or used of total | No numbers chosen yet       |
| Am I near a limit?               | Meter        | Used and limit, two numbers                   | No limits tracked           |
| What happened lately?            | Recap        | Status                                        | Nothing to recap            |
| How long until it's due?         | Countdown    | Due date, status optional                     | Nothing due                 |
| What happens when today?         | Day timeline | A date with a time                            | Nothing scheduled today     |
| How do these compare?            | Bars         | A number, or a count, per record or per group | No data for this period     |
| How much passes or fails?        | Stacked bar  | Status, reason optional                       | Nothing checked yet         |
| What do we have, and is it on?   | Matrix       | Place, status optional                        | Nothing active              |
| Where is each thing in the flow? | Lanes        | A field whose options are the steps           | No lanes                    |
| What are my standing questions?  | Q and A      | Answer, source link optional                  | No questions yet            |
| How fresh is this?               | Freshness    | A last changed date                           | Not refreshed yet           |

**Four parts, always in this order:** the question as the heading, a one-line finding, the card,
and its source, which links to the view.

- **Numbers:** every number comes from the view. The finding is worked out from the same rows and
  can't be typed. _Example:_ "1 of 3 is stuck, and 1 is done."
- **More than 1,000 records:** a card reads the first 1,000 and says so at its foot. Tiles are
  totalled by the API, so they have no such limit.
- **Status:** an icon and the record's own word, never colour alone. `cardStatus.ts` maps words to
  four tones; an unknown word takes its option's colour. _Example:_ "Waiting" is a watch tone.
- **Blocked first:** Needs you and Status table always put blocked records on top. Within a
  status, the view's own order is kept.
- **Done is left out:** Needs you and Countdown don't list records whose status means done.
- **Dates:** day first, with AM or PM. _Example:_ 18 Dec 2026, 9:30 AM.
- **Thresholds:** a meter is near its limit from 85%. A countdown is due soon from 7 days. A
  record is fresh for 1 day and stale after 7.

**Sizes:** a page with the Dashboard layout is a 12-column grid, 6 columns on a tablet and 1 on a
phone. A Document page stacks its cards.

| Size | Of 12 columns | Of 6 columns | On a phone | Widget size |
| ---- | ------------- | ------------ | ---------- | ----------- |
| S    | 3             | 3            | Full width | 170 × 170   |
| M    | 6             | 6            | Full width | 364 × 170   |
| L    | 12            | 6            | Full width | 364 × 380   |

**A size set on the page (#703):** dragging a card's corner, or **Width** and **Height** above the
page, wins over S, M or L. A width under 6 takes half a tablet; any other takes all of it. Picking
a new S, M or L in the card's settings starts again from that size.

**On a canvas (#704):** a page with the Canvas layout starts a card at 280 (S), 420 (M) or 640 (L)
pixels wide. It moves by its handle, because a press inside it belongs to the card.

**Sticky note colours:** a note saves a colour's name, and `workspace-shell.css` maps the eight names
to the `--gem-highlight-*` tokens. Never save a colour value in a block.

**Text, highlight and code colours (#705):** the page editor uses the same eight names for words and
highlights. `workspace-shell.css` maps them to `--gem-text-*` and `--gem-highlight-*`, and the pieces
of code to `--gem-code-*`. The values are the light ones of `@gemsforge/tokens` (GemsForge/ui#157).

**To add a card kind:** add it to `cardTypes.ts`, describe it in `cardDefinitions.ts`, turn rows
into its content in `cardData.ts`, draw it in `DashboardCard.tsx`, and add a sample to
`cardSamples.ts` so the demo page and the tests cover it.

## State and data rules

Use simple component state for an open dialog or selected ID. Use custom hooks
for feature workflows and reducers for related transitions. Schema/CSV edits
invalidate approval; late previews cannot approve an edited draft. Database
filename/profile changes require new confirmation. Do not put server records
into a second copied component-state cache.

Use query hooks for reads and mutation hooks for writes. Query keys must include
record IDs and page scope. Pass cancellation signals through the API client.
Preserve APIError status, distinguish offline from HTTP errors, and keep loading,
empty, error, retry and success states separate. Invalidate only affected cache
keys after writes; never automatically retry a database-changing request.

The file-preview component intentionally owns its short-lived binary request,
AbortController and object URL. This is not a second JSON/server-state cache.
Keep personal data out of browser persistence and the HTTP cache. Client-side
paging limits rendered rows, not API payloads; do not imply server pagination.

## Navigation, accessibility and layout

React owns routes inside the web app; SwiftUI owns native capabilities and the
window. Routes are explicit, not pathname prefixes copied into state. Use router
links and stable IDs, including encoded domain IDs. Keep Back/Forward, deep links,
unknown routes and failed requests consistent. The production base is `/app/`;
API paths remain at the origin root. Features load lazily inside loading/error
boundaries, with explicit reload recovery if a deployed chunk changes.

All controls need a visible label or specific accessible name. Preserve semantic
links/buttons, status/error announcements, the skip link, route focus, named
dialogs and tables, visible focus rings and reduced-motion behavior. Normal text
targets 4.5:1 contrast; automated token checks are not a full accessibility audit.

Use compact 640px, tablet 900px and desktop 1200px thresholds. The
sidebar becomes a sheet below 768px (#668); feature grids stack below desktop. Long text, forms,
previews and dialogs must fit; wide tables scroll inside their region. Verify
actual browser geometry, not only jsdom snapshots. See the recorded fixture
measurements and limitations in the responsive guide.

## Native capability and session rules

There is one gemLife handler, with runtime envelope validation on both sides.
Only the exact trusted loopback origin/main frame may invoke it. Remote pages,
file URLs, arbitrary path payloads, unsupported operations and invalid request
IDs are rejected. Native image/CSV requests open an explicit single-file picker;
return only approved bytes, MIME and filename. Keep path/type/size checks on the
server too; a safe client picker does not replace upload validation.

Declared message names are not proof that a capability is implemented. Currently
file/image picking and device-local session end have native handlers. Images use
the native adapter when hosted; ordinary browser file controls remain available.
Navigation/share capabilities need their own implementation and policy. The
React Console's local sign-in UI uses the API session contract; see
[`Local-Authentication.md`](../docs/Local-Authentication.md).
That account session is separate from the native device-local end/resume
capability, which only clears local UI state and is not server logout or an
access-control boundary. Keep the API private until the deployment security
gate is satisfied; remote/public deployment remains separate.

## Configuration and release workflow

| Setting                        | Where it belongs                                                  |
| ------------------------------ | ----------------------------------------------------------------- |
| DATABASE_PATH                  | Local Xcode Run scheme; ignored .env/export for terminal launcher |
| LIVE_DATABASE_BACKUP_DIRECTORY | Local Xcode Run scheme; ignored .env/export for terminal launcher |
| PROJECTS_TOKEN                 | GitHub repository Actions secret only                             |
| LOCAL_AUTH_USERNAME            | API environment; private local sign-in username                   |
| LOCAL_AUTH_PASSWORD            | API environment; private local sign-in password                   |
| GEM_LIFE_OPERATOR_ACCOUNT_ID   | API environment; existing owner account ID                        |
| GEM_LIFE_CONSOLE_URL           | Optional local host scheme/environment; loopback URL only         |

Never commit secrets to a shared scheme, source file or VITE-prefixed variable.
Only non-secret public configuration belongs in VITE-prefixed settings; never
put private account credentials there.
Foundation and Darwin imports in the Swift launcher are platform modules, not
extra installed packages. Foundation supplies Process/URL/FileManager; Darwin
provides macOS/POSIX functions used by the launcher.

Development: start the React server and run `swift run GemLife` from the repo
root with local environment configured. Production: run
`node Scripts/build-gem-life.mjs`, then `GEM_LIFE_PRODUCTION=1 swift run GemLife`.
The host resource bundle includes versioned React assets, served by the local
release API without Vite. This is not a signed/notarized distribution pipeline.

## Verification and known boundaries

For UI changes run `npm test` and `npm run build` in Console; Console checks CI
runs both. For API changes run `swift test` with personal database settings
removed. Native policy assertions and Swift release compilation complement the
browser fixture; picker presentation and VoiceOver still need a real macOS
smoke/audit when changed. Commit policy and metadata checks do not replace tests.

Original M3 foundation issues were implemented through one numbered branch and
closing PR per issue, with checks before authorized squash merges. Assignees,
labels, milestones, project membership and lifecycle Status use the existing
repository workflow; native issue relationships require explicit inputs rather
than invented dependencies. Do not open/merge unrelated PRs without authority.

Live-data schema mismatch is tracked in [#178](https://github.com/GemsForge/GemsForgeAPI/issues/178):
Education, Employment, Addresses and Transactions currently report missing
attachment columns against the user's configured database. Isolated API tests
passing does not prove that this live schema is migrated. Preserve data, diagnose
the mismatch and back up before any approved migration. Account sign-in,
server pagination, a complete light-mode migration and remote hosting are not
silently included in the completed foundations.
