# Project notebooks

**What this is:** project notebooks stored in GemsForge API, so every tool reads and writes the same rows: notebook pages, scripts, Shortcuts, scheduled refreshes, and Claude or Codex in any repo. Story: [#656](https://github.com/GemsForge/GemsForgeAPI/issues/656).

**Rules:** the notebook rules (slots, status words, views) are in the `project-notebook` skill in GemsForge/gemsforge-plugin. This page covers only the API.

## The data

**Notebook data model**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  H["<b>Hub</b><br/>your account's data space"] --> N["<b>Notebook</b><br/>key: ai-workspace-suite"]:::key
  H --> T["<b>Client token</b><br/>name, scopes, hash only"]
  N --> S["<b>Slot row</b><br/>unique per notebook + slot"]:::done
  N --> I["<b>Item row</b><br/>unique per notebook + kind + key"]
  S --> SF["<b>Slot fields</b><br/>branch, choice, status, why<br/>date, order, version"]
  I --> IF["<b>Item kinds</b><br/>tools, suggestions, audit, inventory"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** one notebook per project; a slot or item key can exist only once, so rows are updated, never duplicated.

| Table | One row per | Unique on |
|---|---|---|
| **`Notebooks`** | Project, such as `ai-workspace-suite` | `HubID` + `Key` |
| **`NotebookSlots`** | Part of the project that needs a choice | `NotebookID` + `Key` |
| **`NotebookItems`** | Row in a list: `tools`, `suggestions`, `audit`, `inventory`, `refresh` | `NotebookID` + `Kind` + `Key` |
| **`ClientTokens`** | Tool allowed to call the notebook routes | `TokenHash` |

- **Keys:** URL names are 1 to 80 lowercase letters, digits or hyphens (`work-computer`). The row keeps the display name (`Work computer`).
- **Dates:** the server sets `date` to today on this machine (`YYYY-MM-DD`) on every change. A `date` sent in a PUT is ignored. Only the import keeps the dates it is given.
- **Versions:** each change adds 1 to `version`. A PUT that changes nothing leaves the row, its date and its version alone.
- **Status words:**

| List | Allowed status |
|---|---|
| **slots** | Decided, Blocked, Open, Proposed (required) |
| **tools, suggestions** | Done, Proposed (optional) |
| **audit** | Good, Weak, Empty (optional) |
| **inventory, refresh** | none |

- **Slot words:** Decided is settled. Blocked is decided but waits on something else. Open needs the owner. Proposed waits for the owner's yes. The rules are in the `project-notebook` skill; the API stores the words it allows (#713).
- **Counts:** a notebook's `counts` give `slots` (all of them) and one number for each word: `blocked`, `open`, `proposed` and `decided`.

**Example:** a notebook with 5 slots, one waiting on a vendor and one waiting on you, reads `"counts":{"slots":5,"blocked":1,"open":1,"proposed":0,"decided":3}`.

**On a page (#702):** each notebook also has a `notebookID`. A page's Notebook block stores it and shows the notebook's title, purpose and counts; see [Connected pages](Workspace.md#routes).

## Endpoints

| Call | Scope | What it does |
|---|---|---|
| `GET /notebooks` | read | Every notebook in your hub, with slot counts |
| `GET /notebooks/{project}` | read | One notebook and its counts |
| `PUT /notebooks/{project}` | write | Create (201) or update (200) the notebook's title, purpose and artifact slug |
| `GET /notebooks/{project}/slots[?status=Open]` | read | Slots in `order` |
| `GET /notebooks/{project}/slots/{slot}` | read | One slot |
| `PUT /notebooks/{project}/slots/{slot}` | write | Update the slot in place (200) or create it (201) |
| `DELETE /notebooks/{project}/slots/{slot}` | write | Remove a slot (204) |
| `GET /notebooks/{project}/{kind}[?status=&slot=]` | read | One list, in `order` |
| `GET`, `PUT`, `DELETE /notebooks/{project}/{kind}/{key}` | read / write | Same as slots, for one list row |
| `POST /notebooks/{project}/import[?dryRun=false]` | operator session only | Bulk upsert; previews unless `dryRun=false` |
| `POST`, `GET /client-tokens`, `DELETE /client-tokens/{id}` | owner session only | Create, list and revoke client tokens |

**Example: read what's waiting on you.**

```http
GET /notebooks/ai-workspace-suite/slots?status=Open
Authorization: Bearer gfc_…

200 OK
[{"key":"work-computer","slot":"Work computer","branch":"Setup","choice":"Keep it separate",
  "status":"Open","why":"Employer rules.","date":"2026-12-18","order":7,"version":3,
  "updatedAt":"2026-12-18T15:20:00Z"}]
```

**Example: change one value.** Every field is optional on an update; a new slot needs `slot`, `branch`, `choice` and `status`.

```http
PUT /notebooks/ai-workspace-suite/slots/work-computer
Authorization: Bearer gfc_…
If-Match: 3
Content-Type: application/json

{"status":"Decided","why":"Agreed on 18 Dec 2026."}

200 OK
{"key":"work-computer", …, "status":"Decided","date":"2026-12-18","version":4}
```

**Example: a list row.** `fields` holds the list's own values and replaces the whole object when sent. Send `"slot": ""` or `"status": ""` to clear one.

```http
PUT /notebooks/ai-workspace-suite/tools/workspace-sync
{"name":"workspace-sync","status":"Proposed","fields":{"kind":"Script","notion":""}}

201 Created
```

## Errors

| Status | When |
|---|---|
| **400** | Bad key in the URL, or `If-Match` isn't a number |
| **401** | No token, or an unknown, expired or revoked one |
| **403** | A client token without the scope the route needs, or on the import |
| **404** | No such notebook, row or list (in your hub) |
| **409** | `If-Match` doesn't match the row's version; the body is the current row. `If-Match: 0` means "only if it doesn't exist yet" |
| **422** | A wrong status word (the message lists the allowed ones), an empty required field, or a new row missing fields |

## How a tool signs in

**How a client signs in**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>You sign in</b><br/>Console, password as today"]:::key --> B["<b>Create a client token</b><br/>name + notebooks:read/write"]
  B --> C["<b>Shown once</b><br/>saved in macOS Keychain"]
  C --> D["<b>Tool sends header</b><br/>Authorization: Bearer gfc_…"]
  D --> E["<b>API checks</b><br/>hash, not revoked, scope"]
  E --> F["<b>Notebook routes only</b><br/>anything else: 403"]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** each tool gets its own revocable token that can only reach notebook routes; it travels in a header, never a URL.

| From | To | How |
|---|---|---|
| **You sign in** | Create a client token | `POST /auth/local` as today, then `POST /client-tokens` with that session |
| **Create a client token** | Shown once | The response holds the only copy of the `gfc_…` value |
| **Shown once** | Tool sends header | Saved in macOS Keychain; the tool reads it from there |
| **Tool sends header** | API checks | `Authorization: Bearer gfc_…`, never a query string |
| **API checks** | Notebook routes only | SHA-256 digest matched, not revoked, scope present |

- **Scopes:** `notebooks:read` for GET, `notebooks:write` for PUT and DELETE. A PUT answers with the row it wrote (or, on a 409, the current row), but write alone can't list or read other rows: give both to a tool that reads.
- **Where a token works:** a token with these scopes reaches only `/notebooks/*`, never the import, `/client-tokens` or any other route. Other scopes open other routes: `workspace:read` for [workspace reads](Workspace.md), `pages:read` and `pages:add` for [finding, reading and adding pages](Workspace.md#routes), `dashboard:read` and `dashboard:write` for the [Owner Dashboard](Owner-Dashboard-API.md). The owner's session works as before.
- **Revoke:** `DELETE /client-tokens/{id}`. The token stops working at once.
- **Never:** put a token in a page, a URL, a repo, a log or AI memory.

**Example: make a token for a script and store it.**

```bash
SESSION=$(curl -s http://127.0.0.1:8180/auth/local -H 'Content-Type: application/json' \
  -d "{\"username\":\"$LOCAL_AUTH_USERNAME\",\"password\":\"$LOCAL_AUTH_PASSWORD\"}" | jq -r .sessionToken)
TOKEN=$(curl -s http://127.0.0.1:8180/client-tokens -H "Authorization: Bearer $SESSION" \
  -H 'Content-Type: application/json' \
  -d '{"name":"notebook refresh","scopes":["notebooks:read","notebooks:write"]}' | jq -r .token)
security add-generic-password -U -s gemsforge-notebooks -a "notebook refresh" -w "$TOKEN"
unset TOKEN SESSION
```

**Example: use it.**

```bash
TOKEN=$(security find-generic-password -s gemsforge-notebooks -a "notebook refresh" -w)
curl -s "http://127.0.0.1:8180/notebooks/ai-workspace-suite/slots?status=Open" -H "Authorization: Bearer $TOKEN"
```

## Who calls it

**Who reads and writes the rows**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart LR
  C1["<b>Claude or Codex</b><br/>any repo"] --> M["<b>Notebook MCP bridge</b><br/>Tools/notebook-mcp"]
  C2["<b>Notebook page</b><br/>in the Claude desktop app"] --> M
  M --> API["<b>GemsForge API</b><br/>127.0.0.1 only"]:::key
  C3["<b>Scripts, Shortcuts</b><br/>scheduled refreshes"] --> API
  API --> DB[("Notebook tables<br/>SQLite")]:::done
  API --> SY["<b>Claude sync</b><br/>copies rows to the artifact"]
  SY --> CA["<b>Artifact cache</b><br/>web and phone, read-only"]
  ST["<b>Studio dashboard</b><br/>decision needed"]:::muted -.-> API
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** everything goes through the API on your Mac; the artifact keeps a read-only cache for the web and phone.

| From | To | How |
|---|---|---|
| **Claude or Codex** | Notebook MCP bridge | Local stdio MCP server `gemsforge-notebooks` ([setup](../Tools/notebook-mcp/README.md), #660) |
| **Notebook page** | Notebook MCP bridge | The artifact's `mcp` capability with server `host:gemsforge-notebooks`, Claude desktop app only |
| **Notebook MCP bridge** | GemsForge API | Client token from Keychain |
| **Scripts, Shortcuts** | GemsForge API | `curl` with a client token from Keychain |
| **GemsForge API** | Notebook tables | Fluent, SQLite |
| **GemsForge API** | Claude sync | Claude reads the API and writes the artifact's rows |
| **Claude sync** | Artifact cache | Read-only copy for the web and phone |
| **Studio dashboard** | GemsForge API | Not yet: reads the cache until remote access exists |

- **Local only:** the API still listens on `127.0.0.1`. No CORS, tunnel or public route is added (`docs/Deployment-Security.md`).
- **Claude artifact pages** can't `fetch()` other hosts. They reach the API only through the local notebook MCP bridge in the Claude desktop app (decided 18 Dec 2026, #656; built in #660, see [`Tools/notebook-mcp/README.md`](../Tools/notebook-mcp/README.md)).
- **Work computer:** nothing here is installed or synced there.

## Moving an artifact's rows in

1. **Export:** read the artifact's collections (for example with Claude's artifact tools) and map them to the import body below. The AI workspace suite stores slots as `data/suite/decisions` with `area` → `slot` and `decision` → `choice`; audit `rating` → `status`.
2. **Preview:** `POST /notebooks/{project}/import` with an operator session. Check the `create` and `update` lists.
3. **Apply:** the same call with `?dryRun=false`. Running it again reports everything as `unchanged`; a row sent without a date keeps its own.
4. **Careful with old copies:** the import has no version check, so an old export overwrites newer edits made through the API. Read the preview's `update` list before applying.

```json
{
  "notebook": {"title": "AI workspace suite", "purpose": "…", "artifactSlug": "…"},
  "slots": [{"key": "goal", "slot": "Goal", "branch": "Direction", "choice": "…",
             "status": "Decided", "why": "…", "date": "2026-12-18", "order": 1}],
  "items": [{"kind": "tools", "key": "t01", "name": "workspace-sync", "status": "Proposed",
             "order": 1, "fields": {"kind": "Script"}}]
}
```

## Database changes

- **Migrations:** `CreateClientTokens` and `CreateNotebooks`, additive and hub-owned, registered last in `LocalDatabaseService`.
- **Live databases:** they get the tables through the operator live-database migration flow (preview, backup, confirm). Prod needs `GEMLIFE_PROD_MIGRATION_ENABLED=true` and the owner's approval.
