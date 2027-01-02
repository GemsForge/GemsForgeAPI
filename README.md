# GemsForgeAPI

Private Swift and Vapor API for GemsForge personal data services.

The project is designed to run locally on a Mac and remain private behind a secure network connection. It uses Vapor for HTTP services, Fluent for database access, and SQLite for the initial local database.

## Current status

The M3 Gem Life UI foundations are documented in
[UI standards](Console/UI_STANDARDS.md), including local session scope,
accessibility, responsive verification, performance and release packaging.
The API includes owner-only local session authentication, with route
authorization and per-account hub isolation in progress. Keep it private until
that work and an operator-reviewed ownership migration are complete; see
[Deployment-Security.md](docs/Deployment-Security.md). Live database
attachment-column compatibility is tracked in
[#178](https://github.com/GemsForge/GemsForgeAPI/issues/178); isolated test success
does not imply the personal database has been migrated.

For local commit-policy enforcement, run `node Scripts/install-git-hooks.mjs`
once per clone. See [Commit policy setup](docs/Commit-Policy.md) for the required
message format, pre-push validation, and GitHub check configuration.

The project currently includes:

- Swift Package Manager project configuration.
- Vapor web framework.
- Fluent database abstraction.
- FluentSQLiteDriver for SQLite support.
- Swift 6-compatible asynchronous application startup.
- SQLite database configuration.
- `GET /health` endpoint.
- Domain and ForgeKeeper models aligned with the Gem Life database.
- Fluent migrations that mirror the existing schema for isolated tests.
- Domain and ForgeKeeper services and routes.
- ForgeKeeper read, hierarchy, and partial-update endpoints.
- Education model, CRUD service, and routes mapped to the existing Life-area
  table.
- Employment model, CRUD service, and routes mapped to the existing Life-area
  table.
- Addresses model, CRUD service, and routes mapped to the existing Life-area
  table, with embedded address responses for Education and Employment.
- Gem Hues model, image model, read services, and routes mapped to Foundation
  reference data.
- A disabled-by-default local database creation workflow that applies the
  approved development migration profile to a new SQLite file without
  modifying the personal database.
- A read-only live schema inspection endpoint for the configured Gem Life
  database.
- A read-only Live Schema view in the React testing console for inspecting the
  configured database before schema changes.
- A preview-and-backup schema builder for new Hub-owned tables, with automatic
  page registration and a Live Schema action to add existing eligible tables
  as saved Table Kit pages in Console navigation.
- A local React + TypeScript testing console for domains, ForgeKeeper pages,
  Gem Hues, Education, Employment, and Addresses, with the original HTML prototype retained as a
  fallback.
- A schema-driven Table Kit workspace with Table, List, and Gallery views,
  searchable/sortable/filterable/grouped collections, and a record inspector.
- Hub-scoped saved view state for collection selection and settings, plus
  per-record presentation state for covers and gallery images.
- Schema-driven Wireframe record creation, plus file and paste import for CSV
  or JSON with property mapping, server validation, one-use confirmation, and
  atomic batch persistence; see [schema-backed data import](docs/Table-Kit-CSV-Import.md).
- A reusable local attachment lifecycle for uploading, safely retrieving,
  previewing, replacing, and removing image references on owner records.
- Automated route, service, model, and integration-focused tests using isolated
  in-memory databases.

Production hosting and remote private-network access remain planned work.
Authentication is owner-only through the local session contract; keep the
API private until deployment security and ownership migration are complete.

## Requirements

- macOS.
- Xcode with Swift support.
- Swift 6.1 or newer.
- A private network connection for remote access when the API is hosted at home.

## Project structure

```text
GemsForgeAPI/
├── Package.swift
├── Package.resolved
├── README.md
├── Console/
│   ├── package.json
│   ├── src/
│   │   ├── features/workspace/
│   │   ├── table-kit/
│   │   └── components/ui/
│   └── README.md
├── Public/
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── Sources/
│   ├── main.swift
│   ├── DatabaseConfiguration.swift
│   ├── Migrations/
│   ├── Models/
│   ├── Routes/
│   └── Services/
├── Tests/
│   └── GemsForgeAPITests/
├── Tools/
│   ├── action-mcp/
│   ├── notebook-mcp/
│   └── workspace-mcp/
└── docs/
    ├── Architecture.md
    ├── Database-Migrations.md
    ├── Database-Relationship-Integrity.md
    ├── Database-Relationship-Inventory.md
    ├── ForgeKeeper.md
    ├── Education.md
    ├── Local-Development.md
    ├── Services.md
    ├── Addresses.md
    ├── Expense-Transactions.md
    ├── Expense-Categories.md
    ├── Expense-Subcategories.md
    ├── Emoji-Labels.md
    ├── File-Metadata.md
    ├── Local-Database-Creation.md
    ├── Notebooks.md
    ├── Owner-Dashboard-API.md
    ├── Service-Logos.md
    ├── Service-Accounts.md
    └── Testing-Console.md
```

The active local browser testing console is the React + TypeScript project in
`Console/`. The original console remains served from `Public/` as a fallback.
See [`docs/Testing-Console.md`](docs/Testing-Console.md) for the workflow and
current Notes-import boundary.

### Entry file

`Sources/ApplicationEntryPoint.swift` is the Vapor application entry point. It creates the application, configures the database and authentication middleware, registers routes, starts the server, and handles asynchronous shutdown. `Sources/GemLife/main.swift` is the separate local launcher that coordinates the API, Console, and native host.

### Dependency registry

`Package.swift` is the Swift Package Manager manifest. It declares the project dependencies and determines which libraries are available to the application and test targets.

### Documentation

- [`docs/Architecture.md`](docs/Architecture.md) explains the project layers,
  entry point, dependency registry, database flow, and testing boundary.
- [`docs/Database-Migrations.md`](docs/Database-Migrations.md) explains schema
  changes and migration ordering.
- [`docs/Database-Relationship-Integrity.md`](docs/Database-Relationship-Integrity.md)
  sets the rule for database-enforced relationships and documents exceptions.
- [`docs/Database-Relationship-Inventory.md`](docs/Database-Relationship-Inventory.md)
  records the read-only DEV relationship audit and known test-schema gaps.
- [`docs/Budget.md`](docs/Budget.md) explains the monthly budget, its math and its routes.
- [`docs/Financial-Accounts.md`](docs/Financial-Accounts.md) explains accounts, balances and net worth.
- [`docs/Chat.md`](docs/Chat.md) explains the Chat page, skills, and how Claude asks before it
  changes anything.
- [`docs/Places.md`](docs/Places.md) explains places, what is in them and avatar rooms.
- [`docs/Local-Development.md`](docs/Local-Development.md) explains building,
  testing, running, branching, and private-hosting assumptions.
- [`docs/Local-Authentication.md`](docs/Local-Authentication.md) documents
  local sign-in configuration, session storage, and logout behavior.
- [`docs/Live-Schema-Management.md`](docs/Live-Schema-Management.md) explains
  the reviewed live-schema workflow, audit history, and recovery procedure.
- [`docs/Services.md`](docs/Services.md) explains the database service layer.
- [`docs/ForgeKeeper.md`](docs/ForgeKeeper.md) documents the existing schema
  mapping, endpoints, configuration, and verification checkpoint.
- [`docs/Education.md`](docs/Education.md) documents the Education table
  mapping, service operations, endpoint contract, and migration boundary.
- [`docs/Employment.md`](docs/Employment.md) documents the Employment table
  mapping, service operations, endpoint contract, sensitive fields, and
  migration boundary.
- [`docs/Addresses.md`](docs/Addresses.md) documents the Addresses table,
  endpoints, migration boundary, and embedded address responses.
- [`docs/Expense-Transactions.md`](docs/Expense-Transactions.md) documents the
  existing Transactions table mapping, API contract, test migration, and
  verification boundary.
- [`docs/Expense-Categories.md`](docs/Expense-Categories.md) documents the
  existing BudgetCategories table, category API, and reference-data rules.
- [`docs/Expense-Subcategories.md`](docs/Expense-Subcategories.md) documents
  the existing BudgetSubcategories table, hierarchy rules, and API contract.
- [`docs/Emoji-Labels.md`](docs/Emoji-Labels.md) documents the reusable emoji
  label registry and its separation from taxonomy identity.
- [`docs/File-Metadata.md`](docs/File-Metadata.md) documents the local-file
  bridge, metadata fields, API contract, and isolated migration boundary.
- [`docs/Attachment-Lifecycle.md`](docs/Attachment-Lifecycle.md) documents the
  upload, retrieval, owner-reference, replacement, cleanup, and console flow.
- [`docs/Service-Logos.md`](docs/Service-Logos.md) documents the existing logo
  table, metadata-only responses, explicit image route, and FileMetadata
  migration boundary.
- [`docs/Service-Accounts.md`](docs/Service-Accounts.md) documents the
  existing Services table mapping, Service Account API contract, and recurring
  expense relationship boundary.
- [`docs/Testing-Console.md`](docs/Testing-Console.md) documents the active
  React testing console, supported read workflows, and API proxy.
- [`docs/Local-Database-Creation.md`](docs/Local-Database-Creation.md) documents
  the guarded local SQLite creation workflow and its migration profile.
- [`docs/Live-Schema-Inspection.md`](docs/Live-Schema-Inspection.md) documents
  the read-only live schema endpoint and its safety boundary.
- [`docs/Table-Views.md`](docs/Table-Views.md) documents the Hub-scoped Table
  View metadata contracts, saved workspace state, record presentations, query
  grammar, schema-drift policy, and migration order.
- [`docs/Milestone-5-Implementation-Ledger.md`](docs/Milestone-5-Implementation-Ledger.md)
  records the M5 issue, test, and pull-request ledger.

The current operational workflow is documented in docs/Workflow-Operations.md.
It covers local configuration, live migrations, attachment relationships,
GitHub Actions, commit policy, story creation, and verification commands.

For the active Console-specific workflow, see [`Console/README.md`](Console/README.md).
It documents the React/Vite development server, local owner-session
configuration, API proxy paths, persistent Table Kit workspace and inspector,
shared form and attachment conventions, and the local schema-builder boundary.
See [`Console/COMPONENT_API.md`](Console/COMPONENT_API.md) for shared workspace
component responsibilities and inspector editing interactions.

## Dependencies

- [Vapor](https://github.com/vapor/vapor) — Swift web framework.
- [Fluent](https://github.com/vapor/fluent) — database abstraction and ORM layer.
- [FluentSQLiteDriver](https://github.com/vapor/fluent-sqlite-driver) — SQLite driver for Fluent.

Swift Package Manager resolves the exact dependency versions recorded in `Package.resolved`.

## Database configuration

The API uses SQLite during initial development. There is no implicit database
fallback: the application requires an explicit `DATABASE_PATH` value so it
cannot silently connect to or create the wrong file.

```text
/absolute/path/to/GemLife_DB_rebuild.sqlite
```

The API connects to the SQLite database selected through the required
`DATABASE_PATH` environment variable:

```text
/absolute/path/to/GemLife_DB_rebuild.sqlite
```

The API does not create or migrate the existing production-style tables during
startup. See [`.env.example`](.env.example) for the configuration placeholder.

The committed `.env.example` is documentation only. The real `.env` file, if
used for terminal development, is local and ignored. Xcode users can set the
same variable in the Run scheme instead.

The optional local database creation console is disabled by default. When
needed for development, configure `LOCAL_DATABASE_CREATION_ENABLED=true` and
`LOCAL_DATABASE_DIRECTORY` to an existing safe directory. The API accepts only
new simple `.sqlite` filenames and never overwrites an existing file or the
personal database. See [`docs/Local-Database-Creation.md`](docs/Local-Database-Creation.md).

## Running the project

Open the project directory in Xcode:

```text
<path-to-clone>/GemsForgeAPI
```

The project can also be built and tested with Swift Package Manager:

```bash
swift build
swift test
```

The Console has its own focused checks. From `Console/`, run:

```bash
npm ci
npm run lint
npm test
npm run build
```

Use `npm run format:check` when reviewing formatting-only changes. These checks
validate the Console bundle and do not replace the Swift API test suite.

To run the API against a development database:

```bash
DATABASE_PATH="/absolute/path/to/GemLife_DB_rebuild.sqlite" \
swift run GemsForgeAPI serve --hostname 127.0.0.1 --port 8181
```

## Run the integrated Gem Life app in development

Run the app launcher from the `GemsForgeAPI` repository root (not from
`Console/` or another project):

```bash
swift run GemLife
```

The launcher starts the API on port `8181` with the dev database, whatever `.env` says, and waits for the Console at `http://127.0.0.1:4173/`,
then opens the native `GemLifeHost` window. Its Vite proxy follows the API port
selected by the launcher. It reuses this project's Console if it is already
running, and stops only processes it started when you press `Ctrl-C`.

The launcher reads the ignored `.env` file automatically; explicitly exported
variables take precedence.

The current verification checkpoint is the health test:

```text
GET /health → 200 OK → ok
```

## Authenticating GitHub for source control

Xcode has its own GitHub authentication area, separate from the GitHub connection used by Codex and separate from the Git credentials used by the command line.

To connect Xcode to GitHub:

1. Open Xcode Settings and select **Source Control**.
2. Enable source control if it is disabled.
3. Choose **Account…** and sign in to the `GemsForge` GitHub account.
4. Create a GitHub personal access token when Xcode requests one.
5. Use a limited expiration period and select only the scopes required by the intended Xcode workflow.
6. Enter the account name and token into Xcode, then sign in.
7. Reopen the project so Xcode refreshes its repository and branch information.

For this project, GitHub source control authentication is used to let Xcode recognize the repository, display branches, review changes, and perform Git operations. Never store a personal access token in the repository or share it in chat.

## Architecture and development

See [`docs/Architecture.md`](docs/Architecture.md) and
[`docs/Local-Development.md`](docs/Local-Development.md) for the current
architecture and development workflow. Route handlers coordinate requests and
responses, while database access belongs in services so it can be tested,
changed, and reused independently.

The repository's security and operational boundaries are documented in
[`docs/Deployment-Security.md`](docs/Deployment-Security.md),
[`docs/Hosting.md`](docs/Hosting.md),
[`docs/Workflow-Operations.md`](docs/Workflow-Operations.md), and
[`docs/Live-Schema-Management.md`](docs/Live-Schema-Management.md). Keep the
API private and use the reviewed backup and migration workflow before changing
the configured personal database.

## Privacy and hosting direction

The intended deployment is private. The API should not be exposed directly to the public internet or require router port forwarding. A secure private VPN can provide access from an iPhone, iPad, or remote Mac while the API runs on a home Mac or future always-on Mac mini.

If the host Mac is asleep or offline, the API will be temporarily unavailable. Independent database backups remain necessary even when the API is hosted locally.

## Project management

Development work is tracked in the private GitHub repository and its Kanban project:

- Repository: `GemsForge/GemsForgeAPI`
- Initial milestone: `v0.1 - MVP API`
- Workflow: Backlog → Ready → In progress → In review → Done

## Personal setup notes

`PROJECT_SETUP_NOTES.md` is a local, ignored file containing the personal
chronological setup history. It is intentionally not part of the repository.
