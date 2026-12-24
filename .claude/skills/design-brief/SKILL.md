---
name: design-brief
description: Make or update a project's design brief by having the owner react to side-by-side options, then record only explicit picks as decisions. Use before the first design work in a project, or when its look, fonts, colours or layout rules change.
metadata:
  layer: engine
  plugin: ai-workspace-kit/design-brief
---
<!-- Managed by GemsForge/platform v0.26.0 (skills/design-brief/SKILL.md). Edit it there, not here. -->

# Design brief by reaction

The owner decides by reacting to options, not by describing taste. Your job is to show real options, record exactly what was picked, and label everything else as proposed.

## 1. Inspect first
- Read `design/DESIGN-BRIEF.md` if it exists, the brand tokens (`@gemsforge/tokens` or `design/tokens.css`), and the product's existing screens.
- Product themes map the GemsForge semantic tokens. They never redefine the brand layer. A client project uses the client's identity, never GemsForge's.

## 2. Show pickers, not questions
Build a self-contained HTML picker page in `design/` for each open question (for example `design/picker-type.html`, `design/picker-colour.html`):
- 3–6 genuinely different options per question, each with a short code (T1, T2… for type; P1… for palette; L1… for layout).
- Render each option on real content from the product, in light and dark.
- Keep the pages: they are the evidence for the brief.

Typical rounds: type, palette, signature element (the one thing people remember), layout density, motion. Add a short interview for mood (rank 3), density, and a "never" list (things the owner never wants to see).

## 3. Record the reactions
- Write the owner's pick **and their own words** for each round.
- Only explicit picks become decisions. Your inferences, defaults and fill-ins are **proposed**.
- Never present a proposal as the owner's decision, in the brief or in conversation.

## 4. Write the brief
Copy `templates/design/DESIGN-BRIEF.md` from GemsForge/platform to `design/DESIGN-BRIEF.md` and fill every section. Keep the section order, so every project's brief reads the same way. Keep the "Decided vs proposed" table current.

## 5. Use it
- Before any design work: read the brief in full.
- New screens or redesigns: give 2–3 structurally different directions, not colour variants.
- Before handing over: mark every "Never" item pass/fail for each direction, check WCAG AA contrast in light and dark, and confirm one element leads on every screen.
- To brief another agent by hand, use `templates/design/design-prompt.md`.
