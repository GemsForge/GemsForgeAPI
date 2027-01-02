---
name: verify-ui
description: Check your own UI work before saying it's done. Render it, screenshot it at desktop and phone widths, run an accessibility check, compare it with the design brief's never-list and the prototype or catalog story, record a short demo video of the change working, and report a checklist. Use after any change to a screen, component, style or theme.
metadata:
  layer: engine
  plugin: ai-workspace-kit/verify-ui
---
<!-- Managed by GemsForge/platform v0.29.0 (skills/verify-ui/SKILL.md). Edit it there, not here. -->

# Verify UI work before reporting it

Passing tests or builds don't prove a screen is right. Look at it.

## 1. Run it
- Start the app the way the repository documents (README or the AGENTS.md project section).
- No API or sign-in available? Stub the network with synthetic data only (Playwright `page.route`). Reuse the repository's own e2e stubs when it has them. Never use real, client or personal data.

## 2. Capture
For every screen the change touches:
- Desktop 1280×800 and phone 390×844; light and dark where the product supports both.
- The states the story touches: empty, loading, error, filled, focus.
- Use `scripts/capture.mjs` from this skill (`--steps demo-steps.mjs` applies the same synthetic stubs as the video and blocks anything unstubbed), or the repository's own capture script.

## 3. Check
- **Accessibility:** run axe (`scripts/capture.mjs` does this). Fix serious and critical findings.
- **Keyboard:** reach and operate every control the change touches; focus is visible and in order; dialogs return focus.
- **Layout:** no horizontal scroll at 390px; nothing overlaps or clips. An app has no page scroll at 1280×800: `scripts/capture.mjs` fails a page on `@gemsforge/tokens` that scrolls, unless it sets `data-size="large"`. For a long page that is meant to scroll, such as a report, pass `--allow-scroll` and say why. Long content scrolls in its own pane, which you can scroll with the keyboard.
- **Code blocks:** syntax is colored. `scripts/capture.mjs` fails a page with a `<pre><code>` block drawn in one color, and prints how it starts. For a block that is plain on purpose, such as sample output, pass `--allow-plain-code` and say why.
- **Can you scan it?** Look at the desktop screenshot of an app screen for five seconds, then mark each line pass, fail or doesn't apply (with why):
  - **Next step:** the top says what needs the reader, with one button.
  - **Lists:** records are in a table grouped by status, with a Board button when work moves through stages.
  - **Color:** status labels are solid, rows are tinted, and each status has a word.
  - **Said once:** no status, count or label repeats on the screen. A table grouped by status has no status column.
  - **Pictures:** in a table or board, each thing is a picture or a word, never both. Outside apps are their real logos; people, kinds and statuses are words.
  - **Process:** steps are a flow map with who does each one, not a paragraph.
- **Brief:** mark each item in `design/DESIGN-BRIEF.md` §7 "Never" pass or fail.
- **Reference:** compare with `design/prototype.html` or the catalog story for the component. Name any difference and whether it is intended.
- **Tokens:** no new raw hex colours or `!important` outside token files.

Fix what fails, then capture and check again.

## 4. Record a demo video
The owner reviews a change by watching it work, before anything merges. Record one short video for every UI change, after the checks above pass.
- **Script:** `scripts/record.mjs` from this skill. Write a small steps file that drives the change (clicks, key presses, waits) and stubs the network with the same synthetic data as step 1:
  ```js
  // demo-steps.mjs
  export async function setup(context) {           // before the page opens
    await context.route("**/api/example", (r) => r.fulfill({ json: { items: ["Example A", "Example B"] } }));
  }
  export default async function (page) {          // after the page loads
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForTimeout(2000);
  }
  ```
  ```sh
  # Codex: .agents/skills/…   Claude Code: .claude/skills/… (same file)
  node .agents/skills/verify-ui/scripts/record.mjs http://localhost:4321/path out/336-site-health-carousel.mp4 \
    --steps demo-steps.mjs --crop "#site-health" --viewport 1280x800 --scheme light
  ```
  `--crop` keeps the video on the one panel that changed and trims the frames before it scrolls into view. Set `CHROME_PATH` to use an installed Chrome.
- **Network:** data calls (fetch, XHR, EventSource, WebSocket) that `setup()` doesn't stub are blocked and listed on stderr, so real data can't reach the video. Stub every listed URL and record again. Pass `--allow-network` only when the app's own server serves synthetic data.
- **No Playwright video?** Its recorder needs a separate ffmpeg download that some proxies block. The script then falls back to a screenshot every 200 ms, stitched at real speed (`--frames` forces this). Animations run: the context sets `reducedMotion: "no-preference"`.
- **ffmpeg** is required. Without it, an uncropped run keeps the raw WebM and says so; a `--crop` run saves nothing, because the full frame could show what the crop leaves out.
- **Content:** one change per video, 10 to 45 seconds. Start on the screen as it loads, then show each new behavior once, slowly enough to follow (about 2 seconds between actions). Show the states the story touches, such as the error state, when they can be stubbed.
- **Data:** synthetic data only. Never record real accounts, secrets, tokens, account IDs, emails or client data, even blurred. Check the finished video frame by frame for anything that looks real.
- **Name and place:** `<issue>-<what-it-shows>.mp4`, kebab case (for example `336-site-health-carousel.mp4`). Attach it to the delivery report for the owner and link it from the PR. Don't commit it to the repository.
- **Can't record?** Say why in the report (no browser, no ffmpeg, screen needs a real sign-in) and give the screenshots instead.

## 5. Report (in your final message)
```
UI self-check
- Screens and states checked: …
- Viewports and themes: …
- Accessibility (axe): N serious, N critical (fixed: …)
- Keyboard and focus: pass / fail (…)
- Scan check: next step / lists / color / said once / pictures / process: pass, fail or doesn't apply (why)
- Never-list: all pass / failed: …
- Matches prototype or story: yes / differences: …
- Not verified: … (and why)
- Screenshots: paths
- Demo video: path, length, what it shows (or why there is none)
- UI suggestions: up to 3 `@gemsforge/ui` or token improvements to offer (or none)
```
