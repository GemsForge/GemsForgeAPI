---
name: visuals
description: Draw every diagram, flowchart, timeline, chart, dashboard or visual asset in the GemsForge brand style without being asked. Use whenever you make a Mermaid diagram, a picture for a doc, PR, issue, Notion page or chat, a dashboard or status page, or a visual built in code.
metadata:
  layer: brand
  plugin: ai-workspace-kit/visuals
---
<!-- Managed by GemsForge/platform v0.26.0 (skills/visuals/SKILL.md). Edit it there, not here. -->

# GemsForge visuals

**What this is:** the house style for anything drawn. Every agent applies it by default; the owner should never have to ask "did you use my style?". Default chat or Mermaid colours are a defect.

## 1. Workflow

**How a visual gets made**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart LR
  A[Pick a pattern] --> B[Write the Mermaid]
  B --> C{check-visual passes?}
  C -- no --> B
  C -- yes --> D[Render and look]
  D --> E[Place it for the destination]
```

**Caption:** pattern first, check, render, look at the image yourself, then place it.

1. **Pick the pattern** in `patterns/` that fits (table below). Copy it; keep its first line (`%%{init}%%`) and the `classDef` lines.
2. **Write it:** `%% title:` and `%% caption:` lines, short box labels (bold first line, a second line for where it lives), the highlight key used once at most.
3. **Check it:** `node SKILLS/visuals/scripts/check-visual.mjs <file.mmd|file.md>`, where `SKILLS` is `.claude/skills` or `.agents/skills`. Fix every violation.
4. **Render it** when the destination needs an image (below): `node SKILLS/visuals/scripts/render.mjs <file.mmd> <out.png> [--with-title] [--svg]`, run from a scratch folder where `npm i mermaid playwright-core` was run (so give the script and the `.mmd` as absolute paths); set `CHROME_PATH` (for example `/usr/bin/google-chrome`) if Playwright has no browser.
5. **Look at the PNG** before handing it over: every label readable, nothing cut off or overlapping, only palette colours, one lead box. If you can't view images, say the image is unchecked.
6. **Place it** by destination (section 4).

| Pattern | File | Use for | Direction |
|---|---|---|---|
| **Process flow** | `patterns/process-flow.mmd` | Procedures, SOPs, any 3+ step process | Top to bottom |
| **Hierarchy tree** | `patterns/hierarchy-tree.mmd` | Goals, orgs, folders, parent/child | Top to bottom tree; one box per child, no subgraphs |
| **Data flow** | `patterns/data-flow.mmd` | Source → store → screen, integrations | Left to right |
| **Timeline** | `patterns/timeline.mmd` | Phases, release plans, history | Left to right, past first |
| **Colour meanings** | `examples/document-meanings.mmd` | A diagram in a guide that uses Do, Automatic, Read and Check | Top to bottom |
| **Worked example** | `examples/goal-hierarchy.mmd` | A real goal: Scope → Goal → Project → board → milestone → one box per story | Top to bottom tree |

## 2. Brand theme

| Part | Value | Where it's set |
|---|---|---|
| **Text** | `#1f2a22` deep green-black | `theme/gemsforge-mermaid.json` |
| **Lines, borders, lead box** | `#365e3c` forest green | same |
| **Secondary text, edge labels** | `#5f6b66` muted grey-green | same |
| **Box fill** | `#f4f4f2` off-white on a white `#ffffff` page | same |
| **Decided / done** | `#e3ede4` green (`:::done`) | `theme/classes.mmd` |
| **To do / waiting** | `#fdf3c4` yellow with a dashed border (`:::todo`) | same |
| **Lead box** | forest fill, white bold text (`:::key`) | same |
| **Skippable context** | grey text (`:::muted`) | same |
| **Headings** | Georgia (Gelasio where Georgia isn't installed): titles, subgraph names, bold first lines | `themeCSS` |
| **Body** | Comfortaa, falling back to Verdana | `fontFamily` |

**Source of truth:** `theme/gemsforge-mermaid.json`. After changing it, regenerate the one-line directive: `node scripts/render.mjs --print-init > theme/init.mmd`, and paste the new line into the patterns (a test checks they match).

**Never:** Mermaid's default purple/yellow theme, `theme: default|forest|dark|neutral`, colours outside the table, mint (a product-only accent), sage or gold outside **Colour meanings** below, more than one `done` and one `todo` box per diagram section, colour as the only signal (to do is also dashed or worded).

### Colour meanings (diagrams in documents)

**Decided (24 Dec 2026, owner):** in a document that uses the BRAND colour meanings, its diagrams use the same four. Paste `theme/meanings.mmd` in place of `theme/classes.mmd`; `examples/document-meanings.mmd` shows it.

| Class | Word | Looks like | Use it for |
|---|---|---|---|
| **`:::do`** | Do | Forest fill, white text | What the reader types or clicks |
| **`:::auto`** | Automatic | Sage `#c5d6c6` fill, dark text | What fills itself in |
| **`:::read`** | Read | Off-white fill, thick `#1f2a22` border | Results and facts |
| **`:::check`** | Check | Gold `#f0c46a` fill, dark text | Stop and look first |

- **One set per diagram:** never mix these with `key`, `done` or `todo`; `check-visual.mjs` fails the mix. The first `do` box is the lead.
- **Word beside it:** the box's second line starts with its word, such as "Do: type it in".
- **Drawn or code-built result cards:** a light off-white card with the icon in a round `#1f2a22` circle. Never a solid black card.
- **Everywhere else:** other diagrams keep the highlight key above, and dashboards keep their status colours.

## 3. Rules every diagram passes

| Rule | Pass when | Checked by |
|---|---|---|
| **Titled** | A bold title above it (`%% title:` or a bold line before the block) | `check-visual.mjs` |
| **Captioned** | One-line caption below it saying what to notice (`%% caption:` or **Caption:**) | `check-visual.mjs` |
| **Themed** | Starts with the `%%{init}%%` line from `theme/init.mmd` | `check-visual.mjs` |
| **On palette** | Every hex colour is in the brand table; sage and gold only in the `auto` and `check` classes | `check-visual.mjs` |
| **Small** | 12 boxes at most (12 events for timelines); split bigger ones | `check-visual.mjs` |
| **Short labels** | Each label line 6 words or fewer, 3 lines at most; first line is the label in `<b>`, second line is where it lives or what it is | `check-visual.mjs` |
| **Plain layout** | Rectangles (a cylinder only for a data store; no rounded or pill shapes), straight lines, top to bottom for anything with levels; show real items (story numbers, names) rather than generic labels (owner decision, 12 Dec 2026, #88) | Your look at the image |
| **Text equivalent** | In a Google Doc or any page that can't render Mermaid, a From / To / How table (one row per arrow) sits right below the chart | Your look at the doc |
| **One lead** | Exactly one `:::key` box: where the reader starts (with colour meanings, the first `:::do` box) | Your look at the image |
| **Readable** | Text at least 13 px at the size it's shown; no overlaps or crossing tangles | Your look at the image |
| **Safe to share** | No secrets, account IDs, client data or personal details; images may sit at a public-if-you-know-the-link URL | You |

**Source:** these come from the scannability standard (`standards/scannability.md`, "Visuals for processes" and "How visuals are made").

## 4. Placing it

| Destination | What to deliver |
|---|---|
| **GitHub (PR, issue, README, repo docs)** | A `mermaid` code block with the init line, a bold title above and **Caption:** below. No image |
| **Notion** | The same `mermaid` code block (Notion renders it); title as bold text, caption below |
| **Google Docs** | A PNG image above a From / To / How table (one row per arrow), every time: follow **Google Docs: image and table** below (owner rules, 12 Dec 2026 #92 and 17 Dec 2026 PLAT-190) |
| **Chat, email or a standalone image** | Render with `--with-title` so the title and caption are in the picture; attach the PNG |
| **A dashboard, status page or process map (web page or artifact)** | The dashboard kit: inline `dashboard/kit.css`, `dashboard/kit.js` and `dashboard/logo.datauri.txt`, rename the status trio in plain words, build with the `GF` helpers listed in `dashboard/components.json` (one schema per component; `dashboard/catalog.html` shows them). Rules and page order: `references/dashboards.md`; every component: `dashboard/example.html` (owner approved the look 13 Dec 2026, #105) |
| **An app or code-built asset** | React + TypeScript with `@gemsforge/ui` and tokens: `references/react.md` and `templates/BrandMermaid.tsx` |
| **Client deliverable** | The client's brand, not this one (the BRAND Google Doc, "Branding by audience"). Use these patterns with the client's palette |

### Google Docs: image and table

**Purpose:** every chart in a Google Doc is a real image with its From / To / How table right below it (owner, 17 Dec 2026, PLAT-190). Docs can only embed an image from a public link, so the image goes through the portfolio's `/charts/` route first.

```mermaid
%% title: How a chart image gets into a Google Doc
%% caption: Render and check here, publish through the portfolio, then embed and check the PDF.
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>Render for Docs</b><br/>top to bottom, no title"]:::key --> B["<b>Check and look</b><br/>check-visual, open the PNG"]
  B --> C["<b>Publish</b><br/>portfolio story PR to /charts"]
  C --> D["<b>Release</b><br/>owner approves production"]
  D --> E["<b>Embed</b><br/>image above its table"]
  E --> F["<b>Check the PDF</b><br/>export and look"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
```

**Caption:** render and check here, publish through the portfolio, then embed and check the PDF.

| From | To | How |
|---|---|---|
| **Render for Docs** | Check and look | `render.mjs` without `--with-title`; draw top to bottom |
| **Check and look** | Publish | `check-visual: ok` and every label readable in the PNG |
| **Publish** | Release | Story PR merged into the portfolio's `staging` |
| **Release** | Embed | Owner-approved release to `main`; production deploy passed |
| **Embed** | Check the PDF | Image inserted above the table; pending notes removed |

1. **Render for Docs:** run `render.mjs` without `--with-title` (the Doc carries the title and caption as text). Draw top to bottom; if the renderer prints a width note, redraw rather than shrink.
2. **Check and look:** `check-visual.mjs` passes and you have opened the PNG. Charts on this route are public to anyone with the link, so never show secrets, account ids, client data or personal details.
3. **Publish:** in GemsForge/professional-portfolio, open a story whose title matches the PR title (the label policy compares them), add the PNG as `public/charts/<id>.png` with `node -e "console.log(require('crypto').randomBytes(12).toString('hex'))"` as the id, run `node --test tests/charts.test.mjs`, link the `.mmd` source in the PR body, review and merge into `staging`. Rules: the portfolio's `docs/charts.md`.
4. **Release:** the link works only on `www.gemsforge.com`, so the image needs a release to `main`. Ask the owner once (decision card), naming what else on `staging` ships with it; then open the `chore/PORT-<n>-release-<date>` PR (or the owner presses the dashboard's Release button), merge it when green, and wait for the "Deploy production Worker" run to pass.
5. **Embed:** with the Google Docs connector, in one batch: `insertText` a newline at the start of the paragraph above the table, `deleteParagraphBullets` on it, set it centred with no indent and `keepWithNext`, then `insertInlineImage` with `https://www.gemsforge.com/charts/<id>.png` at that index. Docs fetches the image itself, so your session doesn't need network access to the site.
6. **Size it:** width in pt at least two-thirds of the PNG's CSS width (half its pixel width at 2x), so 15 px labels show at about 10 pt; at most 482 pt wide and about 600 pt tall (one Letter page). Height = width × PNG height ÷ PNG width.
7. **Tidy and check:** remove any note that says the image is pending, export the Doc as a PDF and look at every page with a chart: image sharp, table right under it, nothing cut across pages.

**Example:** the visuals guide (catalog DOC-85), 17 Dec 2026.

- **Sizes:** the workflow chart (301 × 823 CSS px) went in at 200 × 547 pt; the goal tree (658 × 728 CSS px) at 440 × 486 pt.
- **Shipping:** portfolio PR 462 published both PNGs and release PR 467 put them live; the PDF showed both sharp, each above its table.
- **Until the image is live:** the From / To / How table stands alone, with one line above it saying the image is pending.

## 5. Report

**Report lines:** end any delivery that includes a visual with:

- **Visual:** the file or block, its pattern, and `check-visual: ok`.
- **Rendered:** the PNG path and size, or "code block only". For Google Docs, act on any width note the renderer prints (text under 13 px at 482 pt).
- **Looked at:** yes, with what you checked, or why you couldn't.
