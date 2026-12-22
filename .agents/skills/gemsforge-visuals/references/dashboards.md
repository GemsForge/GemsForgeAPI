<!-- Managed by GemsForge/platform v0.24.0 (skills/gemsforge-visuals/references/dashboards.md). Edit it there, not here. -->
# Dashboards and status pages

**What this is:** the house style for any dashboard, status page, tracker view or process map built as a web page. It comes from the [AI Workspace Jobs and Roles](https://claude.ai/artifact/5scN17eiMyLNEP8KKH4xno) page the owner approved on 13 Dec 2026 (platform #105). Every GemsForge dashboard references it.

**Why:** the owner is a visual learner with ADHD. Text-heavy pages read as bland and her eyes skip the meaning. Statuses, times and numbers must each look different at a glance, and every status must say what it means in plain words.

## 1. Build a page with the kit

**How a dashboard gets made**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: Build a dashboard with the kit
%% caption: Copy the kit in, rename the status trio, build with the helpers, then check it.
flowchart TB
  A["<b>Copy the kit in</b><br>kit.css, kit.js, logo"]:::key --> B["<b>Rename the trio</b><br>GF.STATUS labels"]
  B --> C["<b>Build the sections</b><br>GF helpers"]
  C --> D{"<b>axe and screenshots</b><br>light, dark, phone"}
  D -- fails --> C
  D -- passes --> E["<b>Publish or ship</b><br>artifact or app"]
```

**Caption:** copy the kit in, rename the status trio for the subject, build with the helpers, check, then publish.

1. **Copy the kit in:** paste `dashboard/kit.css` into a `<style>` tag and `dashboard/kit.js` into a `<script>`. Use `dashboard/logo.datauri.txt` as the logo's `src`. A single-file artifact can't load other files, so inline all three.
2. **Rename the trio:** set `GF.STATUS.ok|watch|broken` `label` and `meaning` to plain words for the page's subject. Keep the icons and line styles.
3. **Build the sections** with the helpers in section 3, in the order of section 2.
4. **Check it:** open `dashboard/example.html` for comparison, then run the `verify-ui` checks: axe, light and dark, 1280 and 390 wide, no sideways scroll.

## 2. Page order

| Area | What it shows | Kit part |
|---|---|---|
| **Header band** | Logo, title, one-line short answer, ET snapshot stamp | `GF.header` in `.gf-header` |
| **Number tiles** | 4 to 6 headline numbers, coloured by status when it matters | `GF.tile` in `.gf-tiles` |
| **Section nav** | One link per section, in page order, with short sentence-case labels | `GF.nav` (`.gf-nav`), right after the header band and before `<main>` |
| **Status key** | What each status means, before any data | `GF.key` |
| **Sections** | One idea each, with an icon heading | `GF.heading` in `.gf-section` |
| **Fix list** | What's broken and who fixes it | `GF.card` with `status: "broken"` and `who` |
| **Footer** | Logo, sources, snapshot date | `GF.footer` |

**Fit with the layout standard:** a project dashboard keeps the area order in `standards/project-status-dashboard.md`; this kit sets how each area looks.

## 3. The visual vocabulary

| Kind of information | Looks like | Helper |
|---|---|---|
| **Status** | Pill with icon + word + colour; card border solid, dashed or dotted | `GF.pill`, `GF.card` |
| **Time of day** | Clock badge: "8:39 AM" | `GF.time` |
| **Countdown** | Outlined chip: "Scrum Master in **1h 31m**" | `GF.next` |
| **Schedule** | 24 h lanes with time dots and a "now" line | `GF.day` + `GF.sizeNow` |
| **Headline number** | Big Georgia number on a tile | `GF.tile` (band), `GF.big` (light ground) |
| **Comparison** | Bars on one scale, value at the end | `GF.bars` |
| **Who acts** | Amber "You" tag or green "An agent" tag | `GF.who` |
| **Sequence** | Numbered steps; the owner's step is amber | `GF.steps` |
| **Kind of thing** | Square icon avatar (agent, file, repo, task) | `.gf-av` + `GF.icon` |
| **Where am I** | Sticky bar of section links under the header | `GF.nav` |

**Status trio:**

| Status | Colour | Icon | Line | Default words |
|---|---|---|---|---|
| **ok** | Green | check | Solid | On track |
| **watch** | Amber | eye | Dashed | Needs a look |
| **broken** | Coral | broken link | Dotted | Broken |

**Decided:** the owner approved this look on 13 Dec 2026 ("This looks so much better") in the [project thread](https://claude.ai/code/project/chan_01646MSAErh5e75ABpLum2Sm?thread=cmsg_01646MSAErh5e75ABpLum2SmEHBpjakHseqMTpm1GeUBFq). Amber and coral are dashboard status colours only; diagrams keep the Mermaid palette in `theme/`.

## 4. Rules

| Rule | Pass when |
|---|---|
| **Key first** | The status key with plain-words meanings sits above the first status on the page |
| **Never colour alone** | Every status shows an icon and a word; lines also differ by style |
| **Numbers stand out** | Counts are big Georgia figures, never buried in a sentence |
| **Times are badges** | Every time of day is a clock badge, in ET, with AM or PM |
| **Short text** | Card text 25 words or fewer; one idea per card |
| **Who acts** | Every problem names who fixes it: You or An agent |
| **Tokens only** | Colours come from the `--gf-*` tokens; no raw hex in page CSS |
| **Both themes** | axe shows no serious or critical findings in light and dark, at 1280 and 390 wide |
| **Snapshot honesty** | A page that isn't live says "Snapshot" with its date and time |
| **Section nav** | A page with 3 or more sections has `GF.nav`, built from the same `[id, label]` list as its section ids (letters, digits, hyphens) |
| **Nav behaviour** | Sticky at every width, phones included; on phones its links scroll sideways, never wrap; links are 44px tall with a visible focus ring; every link lands with its heading visible |
| **Header logo** | The logo is 64 by 64 in the header band, left of the title, with alt text "GemsForge logo" |

- **Decided:** the owner specified the section nav and the 64 by 64 logo on 15 Dec 2026 ("Add a sticky section navbar to this page, matching the GemsForge "Google Workspace" dashboard") and said yes to adding it to the kit in the [project thread](https://claude.ai/code/project/chan_01646MSAErh5e75ABpLum2Sm?thread=cmsg_01646MSAErh5e75ABpLum2SmWtoFCVdaH75u9JJFQqR81W) (#150). Plain anchors, no JavaScript, no shadow, no uppercase labels.
- **Decided: sticky on phones too.** The owner's rule is that every page's navigation stays in view (18 Dec 2026); the earlier phone exception made the nav scroll away below 900px, which the AI Workspace Jobs and Roles dashboard showed as a problem.
- **Example:** a page with sections "Sites" and "Fix list" calls `GF.nav([["sites", "Sites"], ["fix-list", "Fixes"]])` and puts `id="sites"` and `id="fix-list"` on those two `<section>` tags.

**Never:** jargon status words without a key (for example "Live / Copied / Gap"), plain grey tables for statuses, a wall of text, emoji as icons, colours outside the tokens.

**Decided: body font.** Comfortaa on every page, notebooks included; Georgia stays for headings (owner, 18 Dec 2026: "I do like Comfortaa", then "Every page"). The kit's `--gf-body` is `Comfortaa, 'Avenir Next', Avenir, system-ui, -apple-system, 'Segoe UI', sans-serif`; `--gf-head` is `Georgia, 'Times New Roman', serif`.

- **Load it or it won't show:** kit.css starts with an `@import` for Comfortaa, which works only while it is the first rule of the page's CSS. A later `@import` is ignored (a live dashboard lost its font this way). If anything comes before the kit, put these in the `<head>` instead: `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Comfortaa:wght@400;600;700&display=swap" rel="stylesheet">`. If the font can't load, the page shows the fallback (Avenir Next on a Mac).

## 5. Component catalog

**What it is:** `dashboard/components.json` lists every kit component with a schema for its inputs, so any agent or project builds from the same parts. `dashboard/catalog.html` shows each one drawn next to its inputs.

**Decided:** the owner asked for the catalog so Codex and other projects can make dashboard templates from these components (15 Dec 2026, thread "Make the AI Workspace dashboard update live", platform #156).

| Field | What it tells you |
|---|---|
| **`name`, `helper`** | The component and the `GF` function that draws it |
| **`purpose`** | When to use it, and what to use instead |
| **`place`** | Where it goes on the page and its wrapper |
| **`args`** | The inputs, in call order, each with a JSON Schema |
| **`classes`** | The `gf-` classes it draws |
| **`example`** | A real argument list: `GF[helper](...example)` |
| **`reactEquivalent`** | The closest `@gemsforge/ui` contract, when there is one |

- **Read before building:** pick components from the catalog; shape your data like `args`; don't hand-write markup a helper already draws.
- **Change together:** a new or changed helper gets its catalog entry in the same PR, then `node dashboard/build-catalog.mjs` rebuilds the page. `npm test` in platform fails when they differ.
- **React apps:** an app on `@gemsforge/ui` uses that package's contracts (`packages/ui/contracts/`); this catalog is for plain-HTML dashboards.
- **Example:** to show three sites, take `Card` from the catalog and call `GF.card({title: "Sample site A", status: "ok", pill: true})` for each, inside `<div class="gf-cards">`.

## 6. Example

**Example:** a site health card for a synthetic "Sample API" that is down.

```js
GF.STATUS.broken.label = "Down";
document.querySelector("#cards").innerHTML =
  `<div class="gf-card broken"><h3>${GF.icon("folder")}Sample API</h3>${GF.pill("broken")}
   <p>14 errors in the last 24 hours.</p>${GF.who("agent", "Roll back to v0.8.0")}</div>`;
```

**Result:** a dotted coral card with a "Down" pill, a broken-link icon and a green "An agent" tag. See every component together in `dashboard/example.html`.
