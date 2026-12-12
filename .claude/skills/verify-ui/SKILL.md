---
name: verify-ui
description: Check your own UI work before saying it's done. Render it, screenshot it at desktop and phone widths, run an accessibility check, compare it with the design brief's never-list and the prototype or catalog story, and report a checklist. Use after any change to a screen, component, style or theme.
---
<!-- Managed by GemsForge/platform v0.5.0 (skills/verify-ui/SKILL.md). Edit it there, not here. -->

# Verify UI work before reporting it

Passing tests or builds don't prove a screen is right. Look at it.

## 1. Run it
- Start the app the way the repository documents (README or the AGENTS.md project section).
- No API or sign-in available? Stub the network with synthetic data only (Playwright `page.route`). Reuse the repository's own e2e stubs when it has them. Never use real, client or personal data.

## 2. Capture
For every screen the change touches:
- Desktop 1280×800 and phone 390×844; light and dark where the product supports both.
- The states the story touches: empty, loading, error, filled, focus.
- Use `scripts/capture.mjs` from this skill, or the repository's own capture script.

## 3. Check
- **Accessibility:** run axe (`scripts/capture.mjs` does this). Fix serious and critical findings.
- **Keyboard:** reach and operate every control the change touches; focus is visible and in order; dialogs return focus.
- **Layout:** no horizontal scroll at 390px; nothing overlaps or clips.
- **Brief:** mark each item in `design/DESIGN-BRIEF.md` §7 "Never" pass or fail.
- **Reference:** compare with `design/prototype.html` or the catalog story for the component. Name any difference and whether it is intended.
- **Tokens:** no new raw hex colours or `!important` outside token files.

Fix what fails, then capture and check again.

## 4. Report (in your final message)
```
UI self-check
- Screens and states checked: …
- Viewports and themes: …
- Accessibility (axe): N serious, N critical (fixed: …)
- Keyboard and focus: pass / fail (…)
- Never-list: all pass / failed: …
- Matches prototype or story: yes / differences: …
- Not verified: … (and why)
- Screenshots: paths
```
