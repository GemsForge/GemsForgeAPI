# Design prompt template

Copy everything inside the fence, fill in the brackets, and paste it to any coding agent.

```text
You are designing for [project]. Before anything else, read design/DESIGN-BRIEF.md in full.
It is the source of truth and overrides your usual layout habits.

Screen or flow to design: [name]
What the person is trying to do here: [one sentence]
Content to use: [real content, or "invent realistic content for …"]
Output: one self-contained HTML file at design/[name].html, showing light and dark themes.

Give me 2–3 genuinely different directions, not colour variants of one layout. For each:
1. Name it and describe it in one sentence.
2. Say how it shows the brief's signature elements (§2) and which mood leads (§3).
3. Use only the brief's fonts and tokens. Never present a proposal as my decision.

Then critique your own work before showing it:
- Mark every item in the brief's "Never" list (§7) pass/fail for each direction.
- Check one element clearly leads on every screen.
- Check WCAG AA contrast in light and dark.
```
