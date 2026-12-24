---
name: docs
description: Drafts any GemsForge document or non-email message from the Drive template library (TEMPLATES index, BRAND Google Doc, GemsForge_Notes_TEMPLATE) and saves new or updated templates back with an index row. Use for proposals, plans, notes, guides, PDFs and Google Docs.
metadata:
  layer: brand
  plugin: ai-workspace-kit/docs
---
<!-- Managed by GemsForge/platform v0.26.0 (skills/docs/SKILL.md). Edit it there, not here. -->

# GemsForge docs

- **What this is:** the procedure every agent (Claude Code, Codex or another) follows to make a GemsForge document. Every document starts from the template library, never a blank page.
- **Pair:** the owner's AI Workspace Kit plugin has the same skill, `ai-workspace-kit:docs`; change both together. This copy is tool-neutral.
- **Style sources:** listed in `standards/style.md` (GemsForge/platform). Email goes to the `email` skill.

## 1. Find the template

**Where the library is:** Drive › GemsForge Templates (folder `1zlaA2El4KzH6Nsz9D4JWap4mN3pPdRCy`). Its index is the Google Doc `TEMPLATES` (`1dJg7wLGIVavxfQGTiyX056QrmMBGADUfEunjLXvehbs`); its style source is the Google Doc `BRAND` (`1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I`).

- **Pick a row:** read `TEMPLATES` and pick the row whose "Use it for" matches. If two fit, pick the closer one and say which.
- **Respect its status:** use **Approved** rows as they are. A **Draft** row is fine; say it's a draft. A **Reference** row is wording to borrow, never the layout.
- **No row fits:** say so, build the closest thing from `templates/document.html` in the library, and offer to save it as a new template (step 5).
- **No Drive access** (for example Codex without connectors): ask the owner to add the template file to the workspace, such as `GemsForge_Notes_TEMPLATE.docx`. Never draft from memory.

## 2. Load the style

**Read BRAND once per session** and apply it; don't restate it in the document.
- **Colours:** signature greens (`#1f2a22`, `#365e3c`, `#5f6b66`, `#f4f4f2`, white), plus sage and gold in documents, only with the meanings in **Colour meanings** below.
- **Fonts:** Georgia headings. Body Comfortaa in Google Docs and Sheets (owner decision, 12 Dec 2026); Avenir Next on websites, apps and PDFs.
- **Audience:** GemsForge correspondence uses GemsForge branding. A client's work shown for review gets a GemsForge frame (`templates/preview-frame.html`). A client's own deliverable uses only the client's brand.
- **Voice:** first person, plain words, short paragraphs, the next step stated clearly.
- **Scannable:** follow `standards/scannability.md`: bold labels, short paragraphs, summary first, flowchart for any process of 3+ steps.

### Colour meanings

**Decided (24 Dec 2026, owner):** in a GemsForge document each colour has one meaning. BRAND, "Color meanings in documents", is the source.

| Colour | Word | Use it for |
|---|---|---|
| **Forest green** `#365e3c`, white text | Do | What the reader types or clicks: steps, "What to do" columns, boxes to fill in |
| **Sage** `#c5d6c6`, dark text | Automatic | What fills itself in: calculated columns and boxes |
| **Deep green-black** `#1f2a22`, white text | Read | Results and facts: "What you see" columns, plain reference tables |
| **Gold** `#f0c46a`, dark text | Check | Stop and look first: warning boxes, filled pale gold `#fdf6e0` with a gold left bar |

- **When to use them:** guides, how-tos and any document that tells the reader what to do. A short note can keep the template's green headers.
- **Key:** put a small key with the four words near the top.
- **Word beside it:** never let colour carry the meaning alone.
- **Table headers:** each header cell takes its column's colour instead of all green.
- **No meaning:** off-white `#f4f4f2` panels, and small headings, which stay forest green as the brand colour.
- **Not for:** email, the website, dashboards (they keep their status colours) or a client's own deliverable.

## 3. Draft

- **Fill, don't redesign:** fill the template's `{{placeholders}}` and keep its layout. No `{{…}}` or `[brackets]` may remain.
- **Never invent** a price, date, scope, deliverable or status the owner hasn't given. Put anything missing in a short "Needs your answer" list above the draft.
- **Client details** come only from that client's own folder or thread. A template built from one client must have every client detail replaced.

### Plans, notes and references as Google Docs

**Start from the Notes template:** copy **GemsForge_Notes_TEMPLATE** (`1TOePI2r00BuZmKdaYnnAhp6wvPbkHpby3EQ4CLtcMUE`) into My Drive or the project's folder, then fill it. Never build from blank, from HTML or from a Markdown export: those arrive unstyled. Without Google access, fill the `.docx` export of the same template and keep its styles.

| Check | Pass when |
|---|---|
| **Page** | Letter; margins 57.6 pt top and bottom, 64.8 pt left and right; header 36 pt |
| **Header and footer** | "GemsForge · Dev Engine" Georgia 9 `#365e3c`, then "Status · Date"; footer "Title · Page X of Y", centred |
| **Title block** | Georgia 24 title with a 1 pt green rule; Georgia 12 italic green subtitle; 8.5 pt grey meta line |
| **Short answer** | A grey `#f4f4f2` one-cell box, 482.4 pt wide, comes first |
| **Headings and body** | H1 numbered, Georgia 16 bold; H2 Georgia 12.5 bold green; body Comfortaa 10 set on every run (the Normal style still says Verdana) |
| **Bullets** | Every bullet starts with a bold lead phrase |
| **Tables** | Equal fixed columns totalling 482.4 pt; green header row with white Georgia bold (or **Colour meanings** headers, step 2); white and `#f4f4f2` rows alternating; first column bold |
| **Emphasis** | Bold for key terms, numbers, decisions; green highlight `#e3ede4` = decided, yellow `#fdf3c4` = to do, one each per section; italic for titles and quotes; underline only on links; Roboto Mono for files and IDs |
| **Placeholders** | None left, including header, footer and the emphasis key |

**Full criteria:** the Notion page criteria and the "Doc standard" tab of the GemsForge Management Sheet.

### Example

- **Request:** "Write up the release plan as a doc."
- **Result:** a copy of the Notes template titled "Release plan, December", the short answer box filled in two sentences, numbered sections, a green-header table of steps, a flowchart with its From / To / How table, and a Decisions and next steps block.

## 4. Deliver

- **PDF** for anything fixed (proposal, guide, invoice, handoff). Render where the brand fonts are installed, then check the embedded fonts (`pdffonts`): only the brand fonts may appear. If others appear, say the PDF still needs rendering with the right fonts; never deliver it as done.
- **Editable** (Google Doc, Sheet or Canva) only when the owner or the client will keep editing it.
- **Where it goes:** the client's or project's folder, never inside GemsForge Templates. Show the owner a preview. Sending it to anyone needs the owner's yes, through `email`.
- **Before handing over:** run `CHECKLIST.md` from the library.

## 5. Save or update a template

- **Strip client details** and replace each with a named `{{placeholder}}`.
- **Save as new:** in the matching library folder, as `GemsForge_<Type>_TEMPLATE.<ext>`. Never overwrite or rename the owner's files; save a new version and say which file it replaces.
- **Index it:** add or update its row in the `TEMPLATES` Google Doc: purpose, channel, file link, status **Draft**. Only the owner marks a row Approved.
- **If an edit is refused:** hand over the new file and say what to change by hand.

## Flowchart: one document

```mermaid
flowchart TB
  A[Find the template in TEMPLATES] --> B[Load BRAND]
  B --> C[Copy the template and fill it]
  C --> D{Passes the checks?}
  D -- no --> C
  D -- yes --> E[Preview for the owner]
  E --> F[Deliver as PDF or editable file]
```

**Caption:** every document starts from a template and passes the checks before the owner sees it.
