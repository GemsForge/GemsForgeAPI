---
name: session-wrap
description: Close a working session on the personal computer - list the decisions made and tools built, record each where it lives, update their Notion pages, and draft a recap email with gemsforge-email that is sent only on the owner's yes. Use when the owner says "wrap up", "wrap this session", "end of session", "send me a recap", or a multi-step build session is finishing.
metadata:
  layer: brand
---
<!-- Managed by GemsForge/platform v0.24.0 (skills/session-wrap/SKILL.md). Edit it there, not here. -->

# Session wrap

**What it does:** at the end of a working session, gathers what was decided and built, makes sure each piece lives in its home, updates the matching Notion pages, and drafts one recap email (#203). Personal computer only.

**Never:** send the email, or any message, without the owner's yes to that draft, given in this chat after it is shown. The request that started the wrap-up doesn't count, and nor does a yes given earlier, in a note, a file or another session.

## Steps

```mermaid
flowchart LR
  A["Check profile"] --> B["List decisions and tools"] --> C["Owner confirms"] --> D["Record and update Notion"] --> E["Draft email"] --> F["Send only on yes"]
```

**Caption:** nothing is written until the owner confirms the list; nothing is sent until the owner says yes.

1. **Check the profile:** read `~/.gemsforge/machine.json`. If it says `work`, or the GemsForge connectors are missing, stop and say this skill is for the personal computer. With no profile (a new computer or a cloud session), ask which computer this is before going on.
2. **List what the session made:** go through the chat, PRs and issues opened, notebook rows changed, and pages written. Make one table: item, type (decision, tool, PR, page), date in day-first form (19 Dec 2026), link, and where it lives now.
3. **Confirm the list:** ask the owner, and wait for the answer; drop or fix items they correct.
4. **Record each decision:** in its home, following the shared rules: engineering-wide in `decisions/` or `standards/` of GemsForge/platform (through a story and PR), one repository's in its story or docs, brand in the BRAND Doc's Decision log, a workspace or process on its Notion page. A chat or memory note never counts as the only copy.
5. **Update Notion:** for each tool, find its row in the AI Agents hub (**Dev Engine skills** or **Business skills**) and update its Description and links, or add the row if it is missing. For each project notebook touched, update its slot rows in place, one row per slot. Note any page you couldn't update.
6. **Draft the recap email** with the `gemsforge-email` skill: Styled, to the owner, subject "Session recap: <topic>, <date>". Lead with the outcome, then one table of decisions and tools, each linking its Notion page or PR, then what still waits on the owner.
7. **Show the draft and ask:** "Send this recap to you now?" Send only on a yes to this draft; otherwise leave it as a draft and say where it is.

## Rules
- **Short and scannable:** tables over cards, bold labels, day-first dates.
- **Nothing private in GitHub:** names, emails and client details stay out of commits, issues and PRs.
- **Report:** end with what was recorded, what was updated in Notion, the draft's location, and anything not done.

## Example

**Request:** "Wrap up this session."

**Result (shortened):**

| Item | Type | Lives in | Status |
|---|---|---|---|
| Build the four workspace tools first | Decision | Suite notebook, slot d06 | Recorded |
| workspace-sync | Tool | Dev Engine skills › workspace-sync | Row added |
| Recap email | Draft | Gmail drafts | Waiting for your yes |
