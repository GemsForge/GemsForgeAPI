# Gem Life for AI tools

**What this is:** a small local MCP server, `gemlife`, that lets Claude Code, Codex and the Claude desktop app find, read and add pages in Gem Life. It runs on your Mac, reads its own key from macOS Keychain and calls only `http://127.0.0.1:8180`. Story: [#868](https://github.com/GemsForge/GemsForgeAPI/issues/868).

**Without AI:** nothing depends on it. Every page can still be made and edited by hand in the app.

## How a page gets to Gem Life

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart LR
  C["<b>Claude or Codex</b><br/>on this Mac"] --> B["<b>gemlife</b><br/>Tools/workspace-mcp"]:::key
  K[("<b>macOS Keychain</b><br/>its own key")] --> B
  B --> API["<b>Gem Life API</b><br/>127.0.0.1:8180 only"]
  API --> P["<b>Your page</b><br/>edit it like any other"]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** the AI tool never sees the key, and the server talks only to the Gem Life on this Mac.

## Tools

| Tool | What it does | API call |
|---|---|---|
| **`list_spaces`** | Lists your spaces | `GET /spaces` |
| **`find_pages`** | Finds pages by words in the title, by space, or both | `GET /pages[?spaceID=]` |
| **`read_page`** | Reads one page as Markdown, up to 100,000 characters | `GET /pages/{id}`, `GET /pages/{id}/blocks` |
| **`create_page`** | Makes a page with its text, in a space or under another page | `POST /pages` |
| **`add_to_page`** | Adds text at the end of a page | `POST /pages/{id}/blocks/append` |

- **All or nothing:** a page and its text are saved together, so a failure never leaves half a page.
- **Text:** headings, paragraphs, nested lists, to-dos, quotes, callouts, code, simple tables and dividers, with bold, italic, strikethrough, code and links. Headings below the third level become third level. Pictures become links.
- **Open pages:** a page that is open in the app shows added text after you open it again.

**Example:** you ask for a page called Bean diary in Garden, with a heading and one to-do. The tool sends:

```json
{"name": "create_page",
 "arguments": {"title": "Bean diary", "space_id": "1524EFE8-72F4-4048-865C-4D108BC1A56B",
               "markdown": "## Week one\n\n- [ ] Buy seed"}}
```

## What it can't do

- **Change or delete:** the key is refused on every route that edits, moves, shares or deletes.
- **See your tables:** records, views and the pages that belong to records stay hidden from it.
- **Reach another address:** `127.0.0.1:8180` is fixed in the code, with no proxy and no redirects.

## What leaves your Mac

**To the AI tool's company:** the titles it lists and the pages it reads, as with any app you connect. Claude sends them to Anthropic and Codex sends them to OpenAI. Don't add `gemlife` to a tool that shouldn't see your pages.

**Planted instructions:** text on a page can try to steer an AI tool. This server can only add, so the worst it can do in Gem Life is make a page or text that you then delete. Your other connected apps have their own rules.

## Set it up

**Before you start:** the Gem Life running on port 8180 must include #868. Have your local username and password ready.

### 1. Make the key and store it

**Rule:** give the key only `pages:read` and `pages:add`. Your password, session and key stay out of the command line and shell history.

```bash
read -r "NAME?Gem Life username: "; read -rs "PASS?Password: "; echo   # zsh, the Mac's own shell
SESSION=$(NAME="$NAME" PASS="$PASS" jq -n '{username:env.NAME,password:env.PASS}' \
  | curl -sf http://127.0.0.1:8180/auth/local -H 'Content-Type: application/json' -d @- | jq -r .sessionToken)
TOKEN=$(printf 'header = "Authorization: Bearer %s"\n' "$SESSION" \
  | curl -sf -K - http://127.0.0.1:8180/client-tokens -H 'Content-Type: application/json' \
      -d '{"name":"workspace MCP bridge","scopes":["pages:read","pages:add"]}' | jq -r .token)
printf 'add-generic-password -U -s gemlife -a "workspace MCP bridge" -w "%s"\n' "$TOKEN" | security -i
unset NAME PASS SESSION TOKEN
```

**To take the key back:** `DELETE /client-tokens/{id}` with your own session. It stops working at once.

### 2. Add it to Claude Code

```bash
claude mcp add gemlife -s user -- "$(which node)" "$HOME/GemsForgeAPI/Tools/workspace-mcp/server.mjs"
claude mcp get gemlife
```

**Example:** ask "Which spaces do I have in Gem Life?"

### 3. Add it to Codex

```bash
codex mcp add gemlife -- "$(which node)" "$HOME/GemsForgeAPI/Tools/workspace-mcp/server.mjs"
codex mcp list
```

**Example:** ask "Make a page called Reading list in Gem Life, with three to-dos."

### 4. Add it to the Claude desktop app

**Rule:** add this under `mcpServers` in `~/Library/Application Support/Claude/claude_desktop_config.json`, with your own absolute paths, then quit and reopen the app (⌘Q).

```json
{
  "mcpServers": {
    "gemlife": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/Users/you/GemsForgeAPI/Tools/workspace-mcp/server.mjs"]
    }
  }
}
```

## Troubleshooting

| You see | Fix |
|---|---|
| **`No token in Keychain for service gemlife…`** | Do step 1 |
| **`GemsForge API isn't answering at http://127.0.0.1:8180`** | Start Gem Life |
| **`HTTP 401 Not signed in`** | The key was taken back, or belongs to another database. Do step 1 again |
| **`HTTP 403 Not allowed: … lacks the pages:add scope`** | The key was made without it. Do step 1 again |
| **`HTTP 404 Not found`** | Look the page up again with `find_pages` |

## Tests

```bash
node --test Tools/workspace-mcp/test/*.test.mjs
```

**CI:** `.github/workflows/notebook-mcp-checks.yml` runs them with the notebook bridge's tests, because both use the code in `Tools/notebook-mcp/lib/`.

## How it connects

- **Trigger:** an AI tool starts `server.mjs` when a session opens, and stops it at the end.
- **Reads:** the Keychain item, spaces, pages and blocks. **Writes:** new pages, and blocks at the end of a page.
- **Live copy:** the file in your checkout that each tool points at. A merge reaches it after `git pull`; the new routes reach the everyday app after a release and a rebuild.
