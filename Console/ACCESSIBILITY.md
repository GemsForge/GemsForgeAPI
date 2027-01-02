# Accessibility standards

Use native links for navigation and buttons for actions. All controls need a
visible label or a specific accessible name. Do not use color as the only
status signal. Shared fields generate stable IDs when one is not supplied.

Keyboard: the skip link targets Current screen; route changes move focus there.
The schema-driven workspace keeps the table/view list, record collection, and
record inspector as distinct named regions. Every schema field must retain its
visible label and semantic control type; table-kit renderers must not replace a
select, checkbox, date, or link with an unlabeled generic control.
Keep a visible 3px focus outline. Controls have a minimum 44px height. Scrollable
tables are named, keyboard-focusable regions with captions and column headers.
Use native dialog focus trapping/restoration, a named heading, Escape dismissal,
and an explicit Close button. Saving errors stay in the editor and are announced.
Never close a dialog just because a save failed.

Announcements: initial loading and success use polite status; errors use alerts.
Do not announce every background refresh. Respect reduced-motion preferences.
Normal text should meet WCAG AA 4.5:1 contrast (large text/non-text UI 3:1).
Token tests cover primary text, muted panel text, actions and notices; they are
not a full accessibility certification. Error notices use dark text on the
danger background rather than low-contrast light text.

Verification: run npm test and npm run build. Also smoke-test Tab/Shift-Tab,
Enter/Space actions, Escape and dialog focus return, 200% zoom, and VoiceOver
on macOS. Test real layouts at narrow widths; jsdom cannot validate visual
focus rings, screen-reader pronunciation, or clipping. Do not claim a complete
VoiceOver audit from unit tests alone.

## Known axe false alarm: wide code and tables in the block editor

- **What axe says:** `scrollable-region-focusable` (serious), on code blocks and simple tables that are wider than an
  editable page, mostly at phone width.
- **Why it is a false alarm:** nothing is out of reach. The text cursor moves into the code or the cells, and they scroll
  with it. axe looks for a Tab stop and doesn't count the cursor.
- **Leave it as it is:** a Tab stop on each of them would only add stops inside the text. `scrollByKey` in
  the shared package's `codeBlock.ts` (GemsForge/ui) leaves them out on purpose.
- **Read-only pages are different:** there is no cursor, so each code block and table must be a Tab stop that the arrow
  keys scroll. The same finding there is a real defect.
- **Tested (31 Dec 2026):** Chromium at 390 px on the package's demo page, by keyboard. **Not tested:** Safari's engine, which
  the Gem Life app uses.

**Example:** in the demo's Swift code, End scrolls to the end of a long line and Home scrolls back.
