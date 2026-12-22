---
name: gemsforge-posts
description: Turns the owner's GemsForge activity recaps into two or three draft social posts in the owner's voice, saved to a styled Drive doc for the owner to edit and post. Use for "make posts from my recaps" or "what can I post this week".
metadata:
  layer: brand
  plugin: gemsforge/posts
---
<!-- Managed by GemsForge/platform v0.24.0 (skills/gemsforge-posts/SKILL.md). Edit it there, not here. -->

# GemsForge posts from recaps

- **What this is:** the procedure every agent (Claude Code, Codex or another) follows to draft GemsForge social posts from the week's work. It never posts anything: the owner edits the drafts and posts them by hand.
- **Pair:** the owner's Claude account has the same skill, `gemsforge-posts`; change both together. This copy is tool-neutral and has no personal details.
- **Style sources:** listed in `standards/style.md` (GemsForge/platform).

## 1. Load the brand (once per run)

- **BRAND Google Doc:** in Drive › GemsForge Templates. Read the font table, the brand-versus-product colour rule and the Decision log. BRAND wins where it disagrees with this skill; apply any decision newer than this skill.
- **No Drive access:** use `standards/style.md` and say that BRAND couldn't be read.

## 2. Gather the week

- **First choice:** the last 7 days of "GemsForge activity recap" emails in the owner's mailbox. Skip subjects starting with "TEST" or "Fwd:" and the "attachments (2 of N)" follow-ups.
- **No mail access:** use the Time Log sheet ("GemsForge Time Log", Drive › Development Utility) and the merged PRs in the GemsForge GitHub organization for the same week. Say that the recaps couldn't be read.
- **Keep only what shipped:** something finished and in use, a visible result, or a lesson the owner stated. Leave out anything a recap marks as unverified, open or failed.

## 3. Pick two or three stories

- **Good story:** a real system the owner uses, with a before, an after and something learned. Prefer anything a screenshot can show.
- **Leave out every time,** and list under "Left out on purpose": client names or data, invoices, prices and contracts (unless the owner said that client may be named); credentials, email addresses, internal URLs and private repository names; internal plumbing with nothing visible yet; anything in draft or unverified.

## 4. Write each post in the owner's voice

- **Voice:** first person, reflective and precise. Openers like "I'm realizing…" and "I'm noticing…" fit. No hype, motivational filler or corporate phrasing.
- **Shape:** 120 to 220 words in short paragraphs. Open with the real moment or problem, then what was built, then the honest result, and end with one question to readers.
- **Never invent:** no number, feeling or outcome that the recap doesn't give. If a post needs the owner's reaction, ask for it under "Check before posting".
- **Hashtags:** two or three from #DigitalOrganization, #SmallBusinessSystems, #Templates, #ClientExperience, #WorkSmarter, #ReuseNotRebuild.
- **Channel:** LinkedIn unless the owner names another.
- **Image:** one real screenshot (a sheet, template or form) and what to crop out (URLs, emails, client data). Never stock imagery; a graphic uses the signature greens (`gemsforge-visuals` skill).
- **Per post, also write:** **Image:** the screenshot and the crop, and **Check before posting:** facts to confirm, names needing permission, anything not live yet.

## 5. Save the drafts

- **Copy the template:** never start from a blank doc. Copy the Google Doc "GemsForge Templates/templates/GemsForge_Post_Drafts_TEMPLATE" (`1o3-NIflNM5bUaGxNKwZO4koqJQZgEWT7Mf_E_begfDY`) into Drive › Marketing as "GemsForge Post Drafts — week of <Mon D, YYYY>". Finished drafts never stay in GemsForge Templates.
- **Keep its look:** header with the green rule, footer with page numbers, Georgia headings. Don't restyle it by hand; BRAND's font table wins for body text.
- **Fill it:** change the header text "Post drafts template" to "Post drafts", replace every `{{placeholder}}`, and repeat the post section once per post, then "Left out on purpose". No `{{…}}` may remain.
- **Fix inherited bullets:** inserted text takes the first paragraph's bullet and indent. Remove bullets and indents on the whole body, then re-add bullets only to check items and the left-out list.
- **Check:** export to PDF and look at it: header, footer with page numbers, no stray bullets, only the brand fonts.
- **No Drive access:** write the same content as a `.docx` built from the template file the owner provides, and say the Drive copy wasn't made.

## 6. Hand back

- **Reply with:** the doc link, one line per post naming its subject, and anything the owner must confirm.
- **Posting:** only the owner posts, schedules or shares. There is no posting connector.

**Flowchart: from recaps to drafts**

```mermaid
flowchart TB
  A[Load BRAND] --> B[Gather the week's recaps]
  B --> C[Pick 2 or 3 shipped stories]
  C --> D[Write posts in the owner's voice]
  D --> E[Copy the post drafts template]
  E --> F{PDF check passes?}
  F -- no --> E
  F -- yes --> G[Hand back the link]
```

**Caption:** drafts always start from the template and pass the PDF check; nothing is posted by the agent.

## Example

- **Request:** "What can I post this week?"
- **Recap line used:** "Shipped a styled Notes template; every new plan doc now starts from it."
- **Post subject:** "Why I stopped starting documents from a blank page", with a screenshot of the template's first page and the Drive URL cropped out.
- **Left out on purpose:** a client handoff from the same week (client not cleared to be named).
- **Check before posting:** confirm how many docs now use the template; the recap gives no number, so the post doesn't either.
