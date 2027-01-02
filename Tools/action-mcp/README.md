# Action bridge

**What this is:** a small local MCP server, `gemsforge-actions`, that runs approved actions on the owner's Mac from a button on a page in the Claude desktop app. The first two start and stop GemsForge API (#834).

**From a press to the command**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  P["<b>Actions page</b><br/>Claude desktop app"]:::key -- "action name only" --> B["<b>Action bridge</b><br/>checks the approved list"]
  B --> D["<b>Mac dialog</b><br/>exact command, Run or Cancel"]
  D -- "Run" --> L["<b>launchd job</b><br/>com.gemsforge.api"]
  L --> A["<b>GemsForge API</b><br/>127.0.0.1:8180"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
```

**Caption:** the page sends a name, never a command, and nothing runs until you click Run on the Mac.

## Tools

| Tool | What it does |
|---|---|
| **`list_actions`** | Whether the API is running, the approved actions with their exact commands, and the last 10 runs. Changes nothing |
| **`run_action`** | Runs one approved action by name, after you click Run |

## Safety

- **Approved list only:** `lib/actions.mjs` holds each program and its arguments. An unlisted name or any extra text is refused before anything runs. No shell reads what a caller sends.
- **You confirm on the Mac:** the dialog shows the exact command. Cancel, no answer in 60 seconds, or no screen all mean no. Agents get the same dialog as the page. Claude may also show its own approval first.
- **No open port:** the bridge talks over stdin and stdout, and only checks `127.0.0.1:8180`.
- **No second copy from here:** if port 8180 is in use, nothing is started. It is checked before the dialog, after it, and again by the job. A Gem Life started on another port (`API_PORT`) isn't seen.
- **Stop is limited:** Stop only stops the `com.gemsforge.api` job. A copy started another way is left alone.
- **Same command as shown:** if the installed files change while Claude is open, the bridge refuses to run until you reopen Claude.
- **Logs:** `~/Library/Logs/gemsforge-actions.log` keeps time, action and result only, and records your OK before anything runs. If it can't be written, nothing runs. The API's own output goes to `~/Library/Logs/gemsforge-api.log`.

## Install

**Rule:** merging a change to the bridge changes nothing on the Mac until you install it, and the owner approves the command it shows first. The API itself is whatever release build is in `~/GemsForgeAPI`, so rebuilding there changes what Start runs.

1. **Preview:** `node Tools/action-mcp/install.mjs` prints the folder, the login setting and the exact command.
2. **Install:** add `--apply`. It copies the bridge to `~/Library/Application Support/GemsForge/action-mcp`.
3. **Claude settings, once:** in `claude_desktop_config.json`, add the server below, then quit and reopen Claude.

```json
{"mcpServers": {"gemsforge-actions": {
  "command": "/opt/homebrew/bin/node",
  "args": ["/Users/<you>/Library/Application Support/GemsForge/action-mcp/server.mjs"]}}}
```

### Start at login

- **Turn on:** `node Tools/action-mcp/install.mjs --login --apply`. From the next login the API starts without a dialog, if port 8180 is free.
- **Turn off:** `node Tools/action-mcp/install.mjs --no-login --apply`. The buttons keep working.
- **Gem Life won't open while this API runs:** `Scripts/run-gem-life.sh` starts its own API on 8180 and quits with "already in use" if the port is taken. Stop this API first. With login start on, you would do that every time.

## Use it from a page

**Rule:** the page declares the bridge in its `mcp` capability. It works only for the artifact's owner, in the Claude desktop app on this Mac.

```json
{"mcp": {"servers": [{"server": "host:gemsforge-actions", "tools": ["list_actions", "run_action"]}]}}
```

```js
const mcp = await claude.use("mcp"); // null where it can't be used
const { payload } = await mcp.callTool("host:gemsforge-actions", "run_action", { action: "start-gemsforge-api" });
showResult(payload.result, payload.message); // running, cancelled, failed, already_running…
```

## Add an action

1. **Check it's worth it:** only commands you repeat. Run a one-off with Claude's Run button.
2. **Write a story,** then add the fixed program and arguments to `lib/actions.mjs`. This version runs one job, so another program also needs its own job and state in `lib/runner.mjs`. Never take arguments from the caller.
3. **Test it:** `node --test Tools/action-mcp/test/*.test.mjs`. The tests use a pretend Mac and never start the real API.
4. **Install it** once the owner has approved the exact command.

**Example:** "Back up the database" would be one more name with its own fixed command, never a "run this command" action.

## Troubleshooting

| You see | Fix |
|---|---|
| **`/app/` shows an error but `/health` says ok** | The built screens weren't found. Reinstall the bridge (**Install**), then Stop and Start the API. If it stays, rebuild with `node Scripts/build-gem-life.mjs` |
| **Mac not reachable** | Open the page in the Claude desktop app on this Mac, and check the server is in Claude's settings |
| **Running, but no Stop** | Something else started the API, such as Gem Life or a terminal. Stop it there |
| **Failed** | Read the end of `~/Library/Logs/gemsforge-api.log` |
| **Helper was updated** | Quit and reopen Claude |
| **Hasn't been built** | Build the release API (`node Scripts/build-gem-life.mjs`) |
