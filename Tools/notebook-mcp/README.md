# Notebook MCP bridge

**What this is:** a small local MCP server, `gemsforge-notebooks`, that lets Claude Code, Codex and the Claude desktop app read and update your project notebooks in GemsForge API. It runs over stdio on your Mac, reads its client token from macOS Keychain and calls only `http://127.0.0.1:8180`. Story: [#660](https://github.com/GemsForge/GemsForgeAPI/issues/660). The API it calls is in [`docs/Notebooks.md`](../../docs/Notebooks.md) (#656).

**No dependencies:** plain Node 20+ built-ins, like `Scripts/*.mjs`. There is nothing to install.

**How a notebook call travels**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart LR
  C1["<b>Claude Code or Codex</b><br/>any repo on this Mac"] --> B["<b>Notebook MCP bridge</b><br/>stdio, Tools/notebook-mcp"]:::key
  C2["<b>Notebook page</b><br/>Claude desktop app"] -- "host:gemsforge-notebooks" --> B
  K[("<b>macOS Keychain</b><br/>gemsforge-notebooks")] -- "gfc_ token" --> B
  B -- "Bearer header" --> API["<b>GemsForge API</b><br/>127.0.0.1:8180 only"]
  API --> DB[("<b>Notebook tables</b><br/>SQLite")]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** every client starts the same bridge; only the bridge holds the token, and it talks only to the API on this Mac.

| From | To | How |
|---|---|---|
| **Claude Code or Codex** | Notebook MCP bridge | Starts `server.mjs` and speaks MCP over stdin and stdout |
| **Notebook page** | Notebook MCP bridge | The artifact's `mcp` capability, server `host:gemsforge-notebooks`, desktop app only |
| **macOS Keychain** | Notebook MCP bridge | `/usr/bin/security find-generic-password`, read on first use |
| **Notebook MCP bridge** | GemsForge API | `Authorization: Bearer gfc_…` to `127.0.0.1:8180` |
| **GemsForge API** | Notebook tables | The #656 routes, scoped to your hub |

## Tools

| Tool | API call | Notes |
|---|---|---|
| **`list_notebooks`** | `GET /notebooks` | Every notebook with its slot counts (blocked, open, proposed, decided) |
| **`list_slots`** | `GET /notebooks/{project}/slots[?status=]` | `status`: Decided, Blocked, Open or Proposed |
| **`get_slot`** | `GET /notebooks/{project}/slots/{key}` | Gives the `version` for `ifMatch` |
| **`put_slot`** | `PUT /notebooks/{project}/slots/{key}` | Send only what changes; `ifMatch` becomes `If-Match` |
| **`list_rows`** | `GET /notebooks/{project}/{kind}[?status=&slot=]` | `kind`: tools, suggestions, audit, inventory, refresh |
| **`get_row`** | `GET /notebooks/{project}/{kind}/{key}` | One list row |
| **`put_row`** | `PUT /notebooks/{project}/{kind}/{key}` | `fields` replaces the whole object; `""` clears `slot` or `status` |

- **Left out on purpose:** the import, DELETE, `PUT /notebooks/{project}` and `/client-tokens`. Do those with an owner session, as `docs/Notebooks.md` describes.
- **Results:** each tool answers with JSON text and the same value as structured content, for example `{"project":"ai-workspace-suite","status":"Open","slots":[…]}`.
- **Errors:** an API refusal comes back as a tool error that starts with the status, for example `HTTP 422 Not accepted: …`. A `409` adds the current row so the caller can re-read and retry.
- **Hints:** the list and get tools are marked read-only; the put tools are marked as changing data (`destructiveHint`), since a put overwrites values. Clients that read the hints can ask before a put; whether they do is the client's own setting.

**Example: the model's view of one change.**

```json
{"name": "put_slot",
 "arguments": {"project": "ai-workspace-suite", "key": "work-computer",
               "status": "Decided", "why": "Agreed on 18 Dec 2026.", "ifMatch": 3}}
```

The bridge sends `PUT /notebooks/ai-workspace-suite/slots/work-computer` with `If-Match: 3` and the body `{"status":"Decided","why":"Agreed on 18 Dec 2026."}`, then returns `{"created":false,"slot":{…,"version":4}}`.

## Safety rules

- **Token:** read from Keychain into memory only. It never goes in arguments, URLs, logs or tool output; the token, or any token-length `gfc_…` text, that would leave the bridge is shown as `gfc_[redacted]`. Only `gfc_` client tokens are accepted, never an owner session token.
- **Host:** `127.0.0.1:8180` is fixed in the code. There is no setting for another host or port, no proxy and no redirect following.
- **Paths:** keys are checked with the API's own rule (1 to 80 lowercase letters, digits or hyphens) and lists against the five kinds before any request, so a value like `../client-tokens` never reaches the API.
- **Logs:** stderr only, never row contents: a start line with the API address and Keychain account, the client's name at `initialize`, then one line per call with the tool name and outcome, for example `[gemsforge-notebooks] put_slot -> HTTP 409`, or the reason when the bridge refuses or fails a call.
- **Work computer:** don't install it there. Nothing in it is meant to leave this Mac.

## Set it up

**Set up the bridge once**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>Run the API</b><br/>127.0.0.1:8180, notebook routes"]:::key --> B["<b>Make a client token</b><br/>read and write scopes"]
  B --> C["<b>Store it in Keychain</b><br/>account notebook MCP bridge"]
  C --> D["<b>Add the bridge</b><br/>Claude Code, Codex, desktop app"]
  D --> E{"<b>Check it</b><br/>list_notebooks answers?"}
  E -- no --> F["<b>Troubleshoot</b><br/>table below"]
  F --> D
  E -- yes --> G["<b>Use it</b><br/>any repo, notebook page"]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** the token is made and stored once; each client then only needs the one command or config entry below.

| From | To | How |
|---|---|---|
| **Run the API** | Make a client token | Sign in with `POST /auth/local`, as today |
| **Make a client token** | Store it in Keychain | `POST /client-tokens` shows the token once |
| **Store it in Keychain** | Add the bridge | `security -i` reads it from stdin, not from arguments |
| **Add the bridge** | Check it | Ask the client to run `list_notebooks` |
| **Check it** | Troubleshoot or use it | An error names its fix; see the table |

### 1. Run the API

**Requirement:** the API with the notebook routes (#656) running on this Mac at `127.0.0.1:8180`, the normal port (`swift run GemsForgeAPI serve --hostname 127.0.0.1 --port 8180`, or the packaged Gem Life app).

### 2. Make a token and store it

**Rule:** one token for the bridge, with both scopes, stored under service `gemsforge-notebooks` and account `notebook MCP bridge`. This keeps the password, session and token out of process arguments and shell history: `jq` reads the password from its environment, and the session and token go to `curl` and `security` on stdin.

**Example:**

```bash
read -rs "PASS?Owner password: "; echo   # zsh; in bash: read -rsp "Owner password: " PASS; echo
SESSION=$(PASS="$PASS" jq -n --arg u "$LOCAL_AUTH_USERNAME" '{username:$u,password:env.PASS}' \
  | curl -sf http://127.0.0.1:8180/auth/local -H 'Content-Type: application/json' -d @- | jq -r .sessionToken)
TOKEN=$(printf 'header = "Authorization: Bearer %s"\n' "$SESSION" \
  | curl -sf -K - http://127.0.0.1:8180/client-tokens -H 'Content-Type: application/json' \
      -d '{"name":"notebook MCP bridge","scopes":["notebooks:read","notebooks:write"]}' | jq -r .token)
printf 'add-generic-password -U -s gemsforge-notebooks -a "notebook MCP bridge" -w "%s"\n' "$TOKEN" | security -i
unset PASS SESSION TOKEN
```

- **Another account name:** set `GEMSFORGE_NOTEBOOKS_ACCOUNT` in the client's config, for example a read-only token stored as `notebook MCP bridge (read-only)`.
- **Revoke:** `DELETE /client-tokens/{id}` with an owner session; the bridge then answers `HTTP 401` until a new token is stored. It re-reads Keychain once after a 401, so a new token works without restarting anything.

### 3. Add it to Claude Code

**Rule:** user scope, so every repo gets it. Use the absolute paths of `node` (`which node`) and of this checkout.

```bash
claude mcp add gemsforge-notebooks -s user -- "$(which node)" "$HOME/GemsForgeAPI/Tools/notebook-mcp/server.mjs"
claude mcp get gemsforge-notebooks
```

**Example:** a session then has tools such as `mcp__gemsforge-notebooks__list_slots`. Ask it "list the Open slots of ai-workspace-suite".

### 4. Add it to Codex

```bash
codex mcp add gemsforge-notebooks -- "$(which node)" "$HOME/GemsForgeAPI/Tools/notebook-mcp/server.mjs"
codex mcp list
```

**Example:** `codex exec "Using the gemsforge-notebooks tools, list the Open slots of ai-workspace-suite."` shows `mcp: gemsforge-notebooks/list_slots (completed)`.

### 5. Add it to the Claude desktop app

**Rule:** add an entry under `mcpServers` in `~/Library/Application Support/Claude/claude_desktop_config.json`, keep the rest of the file as it is, then quit and reopen the app (⌘Q). Developer → Reload MCP Configuration didn't start a newly added server when this was tested, and a page opened before the restart still can't see it. The app starts servers with a short `PATH`, so both paths must be absolute.

```json
{
  "mcpServers": {
    "gemsforge-notebooks": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/Users/you/GemsForgeAPI/Tools/notebook-mcp/server.mjs"]
    }
  }
}
```

**Example:** with a token stored under another account, add `"env": {"GEMSFORGE_NOTEBOOKS_ACCOUNT": "notebook MCP bridge (read-only)"}` to the entry.

### 6. Use it from a notebook page

**Rule:** the page declares the bridge as `host:gemsforge-notebooks` in its `mcp` capability, listing only the tools it calls. It works only while the page is open in the Claude desktop app on this Mac and only for the artifact's owner. Elsewhere `claude.use("mcp")` may give no client at all (other viewers), or a call fails (for example `server_not_connected` on the web or a phone), so the page falls back to its read-only cache. The first call asks you to allow the bridge, and a put may ask you to confirm.

**Example declaration and call:**

```json
{"mcp": {"servers": [{"server": "host:gemsforge-notebooks",
                      "tools": ["list_slots", "get_slot", "put_slot"]}]}}
```

```js
const mcp = await claude.use("mcp");       // null for viewers who can't use it
if (!mcp) {
  showCachedSlots();
} else {
  try {
    const result = await mcp.callTool("host:gemsforge-notebooks", "list_slots",
      { project: "ai-workspace-suite", status: "Open" });
    showSlots(result.payload.slots);        // live rows
  } catch (error) {
    showCachedSlots();                      // web, phone, or bridge not running
    if (error.code !== "server_not_connected") showError(error.code);
  }
}
```

## Troubleshooting

| You see | Fix |
|---|---|
| **`No token in Keychain for service gemsforge-notebooks…`** | Store the token (step 2), or set `GEMSFORGE_NOTEBOOKS_ACCOUNT` to the account you used |
| **`… isn't a gfc_ client token`** | The item holds something else, such as an owner session token; store a client token |
| **`GemsForge API isn't answering at http://127.0.0.1:8180`** | Start the API (step 1) on port 8180 |
| **`HTTP 401 Not signed in`** | The token was revoked or is from another database; make and store a new one |
| **`HTTP 403 Not allowed: … lacks the notebooks:write scope`** | The token is read-only; use one with both scopes for puts |
| **`HTTP 404 Not found`** | Check the notebook key with `list_notebooks`, then the slot or row key |
| **`HTTP 409 Conflict`** | Someone changed the row; re-read it and retry with the new `ifMatch` |
| **No `gemsforge-notebooks` tools in the client** | Check the absolute paths with `claude mcp get` or `codex mcp list`; quit and reopen the desktop app after editing its config |
| **Page shows `server_not_connected` in the desktop app** | The app hasn't started the bridge: quit and reopen it (⌘Q), then open the page again |

**Logs:** Claude Code keeps the bridge's stderr in `~/Library/Caches/claude-cli-nodejs/<project folder>/mcp-logs-gemsforge-notebooks/`; the desktop app writes it to `~/Library/Logs/Claude/mcp-server-gemsforge-notebooks.log`.

## Tests

```bash
node --test Tools/notebook-mcp/test/*.test.mjs
```

- **What they cover:** each tool's method, path, query, body and `If-Match`; key and list checks before any request; 401 retry, 403, 404, 409 and 422 replies; API down; Keychain missing or wrong; the token only in the `Authorization` header and never in output or logs; the MCP handshake over stdio; `server.mjs` writing only JSON-RPC to stdout.
- **CI:** `.github/workflows/notebook-mcp-checks.yml` runs them when this folder or `Tools/workspace-mcp/` changes. That bridge uses the code in `lib/` too (#868).

## How it connects

- **Trigger:** a client (Claude Code, Codex, the desktop app) starts `server.mjs` when a session opens and stops it when the session ends.
- **Reads:** the Keychain item and the notebook routes. **Writes:** slot and list rows, through `PUT` only.
- **Live copy:** the file in your checkout that each client's config points at. Merging into `staging` reaches it once that checkout is on a commit with the change (`git pull`); configs point at the main checkout, so no other step is needed.
