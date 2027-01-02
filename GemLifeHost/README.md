# Gem Life SwiftUI host

This target is the native macOS shell for the Gem Life application. It keeps
SwiftUI responsible for the application window and native lifecycle while the
existing React + TypeScript Console remains responsible for Gem Life screens,
navigation, responsive layout, and API presentation.

## Production packaging

Run `node Scripts/build-gem-life.mjs` from the repository root. It builds React,
stages its generated output under `GemLifeHost/Resources/Console`, stamps the
Git revision/build time, and builds both Swift executables in release mode.
Generated assets are ignored by Git; the resource folder is copied into the
SwiftPM host bundle. `--assets-only` stages assets without compiling Swift.

**The app:** the script then puts the host and its [desktop widgets](#desktop-widgets) in
`.build/app/Gem Life.app`, signed for this Mac only. This step needs Xcode.
`--install` keeps the app in `~/Applications` and leaves a link in `.build/app`; later builds from
the same folder update the installed copy.

Launch with `GEM_LIFE_PRODUCTION=1 swift run GemLife` using your usual ignored
local environment file. The launcher locates the release resource bundle,
starts the API on loopback, waits for readiness, and loads `/app/` in the app.
Opened on its own, the app has no API to show and says how to start it.
Vite is not required.

**Two apps, one host (#675):** **File › New Avatar Window** (Shift-Command-N) opens the avatar app at
`/app/avatar/`, and **File › New Console Window** (Command-N) opens the Console. Both use the same API and
database, so they can be open side by side. Each window signs in for itself. A link from one app to the
other opens in the same window. The app quits when its last window closes.

This is a local release workflow, not signing/notarization
or an App Store distribution pipeline. The API and its configured database
remain required; no API account authentication is implied.

**Development:** without `GEM_LIFE_PRODUCTION=1`, the launcher always opens the dev
database, on port 8181 (#855).

**Production database:** `GEM_LIFE_PRODUCTION=1` only picks the packaged build.
The database comes from `GEMLIFE_ENVIRONMENT`, and a local `.env` that sets
`dev` opens the dev database even with `GEM_LIFE_PRODUCTION=1`. To run on the
production database, set the environment and both production paths. The
launcher needs no `DATABASE_PATH` when `GEMLIFE_ENVIRONMENT` is `prod`:

```text
GEM_LIFE_PRODUCTION=1 GEMLIFE_ENVIRONMENT=prod \
  DATABASE_PATH_PROD=/path/to/GemLife_DB_prod.sqlite \
  LIVE_DATABASE_BACKUP_DIRECTORY_PROD=/path/to/database-backups/prod \
  swift run GemLife
```

Check the API's first log lines: "Configured Gem Life database environment:
prod" and the production database path. If it says `dev`, stop and relaunch
with the variables above. A notebook or MCP token issued on one database
answers 401 on another.

**Stopping it:** press Ctrl-C in the terminal, `kill` the `GemLife` process, or
close the terminal tab. The launcher passes the signal on to
`Scripts/run-gem-life.sh`, which stops the host, the Console (dev only) and the
API, frees its port (8180, or 8181 in development) and exits with 130 after Ctrl-C. Closing the last host
window stops the API and Console too. A process that hasn't stopped after 10 seconds
is forced to (#737). `node --test Scripts/run-gem-life.test.mjs` checks this
with stub processes (#724).

**Keeping it running without a terminal:** build once with
`swift build --product GemLife`, then start `nohup .build/debug/GemLife &` with
the same variables. `nohup swift run GemLife` doesn't work for this, because
`swift run` turns the closed-terminal signal back on (#737).

The API serves the packaged UI at `/app`, keeping API URLs at their existing
root paths. BrowserRouter uses the build's `/app/` base. Hashed `assets/` files
are immutable for one year; HTML and the `gem-life/` avatar and room files are
revalidated. The app's own files load without a session, because the sign-in page
is one of them; every API route still needs one. Missing assets return 404;
missing bundles return an actionable 503. Traversal/symlink escapes outside the
bundle are rejected. Never point the assets setting at a personal-data folder.

### Your own Gem

**Setting:** `GEM_LIFE_AVATAR_DIRECTORY` names a local folder with your avatar. Its
files replace the placeholder's under `gem-life/avatar/`, in the packaged app and
in the dev Console. Leave it empty to keep the placeholder.

**In the folder:** `avatar.json` (see `schemas/gem-life/avatar.schema.json`), one
`.glb` and one still image per outfit, with no subfolders. Paths inside
`avatar.json` keep the `gem-life/avatar/` prefix.

**In a room:** an outfit may also have `room_pictures`: your Gem already standing in
My Space, with their shadow and mirror reflection. They fit only the room picture they
were made from. Without them, the room shows the outfit's still.

**Example:** `GEM_LIFE_AVATAR_DIRECTORY=/Users/sample/GemLife/avatar` in `.env`, then
relaunch. New files show on the next reload, with no rebuild.

**Keep it private:** put the folder outside this repository, and keep nothing else
in it. Like the app's own files, the avatar loads without a session, so anyone who
can reach the API can fetch it. The API listens on this Mac only by default.

### Content policy

Content policy allows only same-origin scripts/connections, scoped previews and `blob:` reads,
which the 3D viewer needs for textures packed inside a GLB.
Rebuild to change the bundle; do not overwrite shipped hashed files in place.

For route tests: `swift test --filter GemLifeAssetRouteTests`. These use temporary
fixture files only and do not connect to the configured personal database.

## After a release

**Merging isn't deploying:** the app on your Mac runs the bundle from the last
build, whatever branch that was. A release PR merged into `master` changes
nothing until you rebuild from `master` and relaunch.

**Steps, in order:**

1. **Quit the app.** Close every Gem Life window (or press Cmd-Q): the host quits and its API stops.
2. **Check out `master`.** From the repository root: `git switch master` and
   `git pull --ff-only`. Never build production from `staging` or a story branch.
3. **Build.** Run `npm ci` in `Console`, then `node Scripts/build-gem-life.mjs --install`
   from the repository root. The build script doesn't install packages, so without
   `npm ci` it keeps the old ones and any security fixes in them are left out.
4. **Relaunch** with the production database command in
   [Production packaging](#production-packaging).
5. **Check it.** Confirm `GET /health` answers and `/app/` loads, and that
   `GemLifeHost/Resources/Console/build-version.json` names the `master` commit
   (`git rev-parse HEAD`); `"dirty": true` means uncommitted changes went into
   the build. Then open the screens the release changed.
   A `/app/` 503 while `/health` answers means the Console assets weren't
   found (`GEM_LIFE_ASSETS_DIRECTORY`): rerun the build step and relaunch.
6. **Migrate, if the release has migrations.** Use the Console's **Repository
   migrations** preview, with a verified backup first, as in
   [the database promotion workflow](../docs/Database-Promotion-Workflow.md).

**Example:** release PR #653 merged into `master` as `92a25856`. Until you run
steps 1–4, `build-version.json` still names the revision you last built and the
app runs that code; afterwards it names `92a25856…`.

**Rollback:** rebuild and relaunch the previous `master` commit the same way.

## Local development

For development, run the app launcher from the repository root:

```text
swift run GemLife
```

In development, the launcher starts the API and Console, waits for the Console
to respond, and then opens the native host. The integrated release launcher
passes the selected API port's `/app/` URL to the host. Set
`GEM_LIFE_CONSOLE_URL` in the host scheme to use another loopback URL.
Remote/file URLs are rejected.

The repository-level launcher loads the ignored local `.env` file
automatically. `swift run GemLife` is the convenient command for it and must
be run from the `GemsForgeAPI` repository root, not from `Console/` or another
repository.

## Menu bar item

**What it shows (#677):** how many things need you, one key number and what's next, from one
dashboard page. The count also sits beside the menu bar icon. **Open dashboard** opens that page and
**Log** opens New record in the table you choose.

| Line       | Comes from                               |
| ---------- | ---------------------------------------- |
| Needs you  | the dashboard's first Needs you card     |
| Key number | its first Meter or Tile row card         |
| Next       | its first Day timeline or Countdown card |

**Which dashboard:** a page whose layout is Dashboard, named at the top of the panel. With one, it is used.
With several, the name is a picker; the choice is kept on this Mac, by page ID.

**Colours:** each line's icon takes its card's status colour: red for blocked or over, gold for near or
waiting, green for fine. The card's own status word stands beside it, and VoiceOver reads it. A line whose
card has no status stays grey.

**Same numbers:** the Console works the summary out with the dashboard cards' own code
(`Console/packages/engine/src/features/menu-bar/`) and hands plain text to the host. The host only draws it, and
never holds the sign-in token. It needs no AI and no network beyond this Mac.

**When it refreshes:** when the menu opens, after a record is saved, and every 5 minutes. Changing a
dashboard's cards shows at the next of these. A failed refresh keeps the last numbers, says so, and shows when
they were read. Signing out clears them. One card that can't be read says why on its own
line until the next refresh.

**Several windows:** it follows the signed-in window that saved last. When that one closes, it moves to
another. While a form such as New record is open, Log and Open dashboard only bring the window
forward, so what was typed in it stays.

**Example:** the dashboard's Meter card says Eating out is at 91%, so the menu says "Key number · Near the
limit" and "Eating out: 91%", with a gold icon.

**Can't see it?** On a full menu bar, macOS puts the icon behind the `«` arrow or the camera notch. Hold
Command and drag it to the right, or remove an icon you don't use.

**It lives with the app:** closing the last window quits Gem Life, menu bar item included. Minimize or hide
the window to keep it.

## Desktop widgets

**What they show (#772):** one dashboard card each, on the Mac desktop or in Notification Center.

| Size   | Shows                                                      |
| ------ | ---------------------------------------------------------- |
| Small  | the card's question, its finding and its status            |
| Medium | the question and the finding, with the card's first 2 rows   |
| Large  | up to 7 rows, with a bar where the card has one            |

**Add one:**

1. Build with `node Scripts/build-gem-life.mjs --install`, launch Gem Life and sign in.
2. Control-click the desktop, choose **Edit Widgets** and find **Gem Life**.
3. Add a size, then Control-click the widget and choose **Edit "Gem Life"** to pick its card.

**Same numbers:** the Console works every card out with the dashboard's own code
(`Console/packages/engine/src/features/menu-bar/widgetCards.ts`), up to 60 cards. A widget only draws what it was given.

**Logo:** the GemsForge logo stands beside the question, and is the app's icon.

**Icons:** each row has one that follows the words in its title, such as a cart for Groceries and a plane for
Travel. A title with no match shows its status's icon, or a dot. The words are in
`GemLifeWidgets/Extension/RowSymbol.swift`.

**When they refresh:** after a record is saved and every 5 minutes, while Gem Life is open and signed in.
Each widget says when its numbers were read, with the day once that isn't today. macOS decides when it
redraws, so a widget can be some minutes behind. Closing Gem Life keeps the last numbers; signing out clears them.

**Clicking one** opens its dashboard in Gem Life. If Gem Life isn't signed in yet, the dashboard opens after sign-in.

**Where the numbers are kept:** `~/Library/Application Support/GemLife/widgets/cards.json`, readable by
your Mac account only. It holds every dashboard card, not only the ones on the desktop, and no sign-in
token. The widget has no network access, and Gem Life's folder there is the only one of yours it may read.

**Which database:** the packaged app writes the file for whichever database it was launched with.
`swift run GemLife` without `GEM_LIFE_PRODUCTION=1` never writes it.

**Example:** a Small widget on the Meter card says "Am I near a limit?", "Eating out is near its limit."
and "Near the limit", then "Updated 9:05 AM".

**Changing the widget:** `GemLifeWidgets/GemLifeWidgets.xcodeproj` holds the extension. Its views are in
`Extension/`; the card's shape and colours are in `GemLifeHost/`, because the app uses them too.

## Bridge boundary

`GemLifeBridge.swift` registers one `gemLife` WebKit message handler and
decodes the shared envelope. React uses `Console/packages/engine/src/bridge/index.ts` to send
messages to the host and subscribe to native events. Declared envelope types
include navigation, file/image requests, local-file results, sharing, session
events, the menu bar summary, the desktop widgets' cards, and native errors.

**Menu bar messages:** the Console sends `summary` with `action: changed` when it is ready and after a save,
and `action: show` with the summary as JSON. The host sends `summary` with `action: refresh` and the chosen
dashboard's ID, and `navigate` with a `page` ID or a `table` name.

**Widget messages:** the host sends `widgets` with `action: refresh` and a `run` ID. The Console answers with one
`action: card` for each card, then `action: done` and the `count`, or `action: failed`. The host saves a set
only when all of it arrived. A widget opens `gemlife://page/<ID>`; the host accepts a plain ID there and
nothing else.

The envelope carries a stable type, an optional request ID, and string payload
fields. Native code must return safe metadata or approved content handles; it
must not expose arbitrary filesystem paths to React. The one path it sends is that of an
image the owner just picked (below).

## File and bridge security

The host accepts only an exact configured loopback origin (scheme, host, port).
Remote navigation, subframes, file URLs, and credentials in URLs are rejected.
**Links out:** a link the owner clicks that opens a new window, such as **Open in Drive**, opens in their
browser when it is a plain `http` or `https` address outside the Console. The app's window stays where it is.

Each bridge request must originate in the trusted main frame and match the
current web view origin. Request bodies are capped at 16 KB.

`requestImage` and `requestFile` require a short request ID and accept no path
payload. They open an explicit system picker for one image or CSV respectively.
Cancellation returns no file. The host rejects directories, symbolic links,
empty/oversized files (10 MB limit), unsupported types, and undecodable images.
Only the selected filename, MIME type and base64 bytes are returned, and for an image also
its path, so its record can say where the original is (#708); security
scoped access ends immediately after reading. No folder access is granted to
JavaScript. Concurrent picker requests are rejected. Other bridge operations
are unsupported until implemented with their own permission checks.

**The page's own file inputs and questions (#799):** an image or file added to a page, a cover and a CSV use the web page's
file input, which opens the same system picker. The page gets the picked files and no path, so an image added this way
doesn't know where its original is until you enter it. A question such as the Trash's **Delete permanently** shows as a
Mac alert, and only **OK** goes ahead. Both answer only the Console's own page, not a frame inside it.

React converts selected bytes to a browser File and uses the existing upload
endpoint. Uploaded previews use file metadata IDs, never native paths. **Reveal in Finder**
sends no bridge message: the Console asks the API, which opens the path saved on the file. The API
continues to validate content and storage paths independently. This boundary is
not account authentication and does not secure an API exposed on the network.

Verification: `swift build --product GemLifeHost`; then run the host policy, menu bar
summary and widget assertions with the command below. The picker, the menu bar and
the widgets on the desktop require a macOS UI smoke test.

```bash
swiftc -swift-version 6 GemLifeHost/HostPolicy.swift GemLifeHost/CardStatus.swift GemLifeHost/MenuBarSummary.swift GemLifeHost/WidgetCards.swift Tests/GemLifeHostPolicyTests/main.swift -o /tmp/gem-life-host-tests && /tmp/gem-life-host-tests
```
