---
name: gemsforge-promo
description: Make a square GemsForge-branded promo graphic that celebrates a new feature, built from real app screenshots. Use for promo post, launch graphic, announce this feature or social image requests.
metadata:
  layer: brand
  plugin: gemsforge-promo/gemsforge-promo
---
<!-- Managed by GemsForge/platform v0.24.0 (skills/gemsforge-promo/SKILL.md). Edit it there, not here. -->

# GemsForge feature promo

- **What this is:** the procedure every agent (Claude Code, Codex or another) follows to make a GemsForge feature promo graphic. It never posts anything: posting is the owner's job.
- **Pair:** the owner's Claude account has the same skill as the `gemsforge-promo` upload; this copy is the source (#224). Change both together until the upload is removed.
- **What it makes:** one 1080×1080 PNG (rendered at 2x) that announces a feature. It shows a real screenshot of the feature inside a tilted browser window, adds a phone shot, puts a short headline over the GemsForge greens, and lists up to four features.
- **First example:** the Aura shared dev console promo (17 Dec 2026).

## 1. Gather

- **Feature facts:** take them from the merged story or PR. Never invent a capability.
- **Release state:** check it and word the graphic to match. If the feature is not on production, use the tag **New**, never "Now live".
- **Screenshots:** reuse the story's verify-ui evidence (desktop 1280×800 and phone 390×844, light) when it exists. Otherwise run the app locally on synthetic data and capture both views.
- **Safe shots:** never use real names, emails, tokens or account IDs. Look at each shot before using it.
- **Logo:** use the data URI in the gemsforge-visuals skill at `dashboard/logo.datauri.txt`. Show it on a white tile.

## 2. Build the HTML (fixed 1080×1080 page)

- **Background:** `radial-gradient(circle at 78% 18%, #365e3c 0%, #365e3c 30%, #1f2a22 100%)` with a faint white 40px grid (5% opacity).
- **Top bar:**
  - **Logo:** the logo tile (72px).
  - **Name:** "GemsForge" in Georgia/Gelasio bold 28px, with the product name below it in small caps, Comfortaa, `#e3ede4`.
  - **Tag:** right-aligned on `#e3ede4` with `#365e3c` text ("New").
- **Headline:** Georgia/Gelasio bold 62px in white, two lines at most. Put one word in italic `#e3ede4`. Example: "One dev console. For *every* GemsForge app."
- **Desktop window:**
  - **Frame:** a `#f4f4f2` browser frame with three grey dots and a URL pill such as "localhost · <Product>". Never show a real hostname.
  - **Shot:** the desktop screenshot inside it, tilted with `perspective(1600px) rotateY(-10deg) rotateX(4deg)` and a deep shadow. It may bleed off the right edge.
- **Phone:** the phone screenshot in a `#1f2a22` bezel (28px radius), placed bottom right over the window.
- **Feature list:** two to four rows on the left, below the headline. Each row has:
  - **Number:** a numbered `#e3ede4` circle.
  - **Label:** bold Georgia, three words or fewer.
  - **Line:** Comfortaa, eight words or fewer, in `#e3ede4`.
- **Footer:** a short tagline on the left ("Built once. Shared everywhere.") and **gemsforge.com** in Georgia on the right.
- **Fonts:** Comfortaa and Gelasio come from Google Fonts. Georgia is listed first in the font stack.
- **Colours:** only `#1f2a22`, `#365e3c`, `#5f6b66`, `#f4f4f2`, `#ffffff` and `#e3ede4`. Never add an off-palette tint, such as a lighter green for a gradient.
- **No screenshot available:** make a text-only card instead, with the same top bar, headline, feature list and footer on the same background.

## 3. Render

```js
import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1080, height: 1080 }, deviceScaleFactor: 2 });
await p.goto("file:///tmp/promo/promo.html");
await p.waitForLoadState("networkidle");
await p.evaluate(() => document.fonts.ready);
await p.screenshot({ path: "/tmp/promo/promo.png" });
await b.close();
```

- **Where:** run it from a scratch folder where Playwright resolves. Never add Playwright to a repository for this.

## 4. Check before handing over

- **Look first:** open the PNG and check each point below.
- **Nothing overflows:** no text overflows or is cut off, and nothing overlaps the headline or the feature list. If it does, shrink the type, don't crop.
- **It's readable:** labels are readable at phone size, so cut words before you shrink them. The owner prefers few words.
- **Colours match:** only palette colours are used, and the tag matches the release state.
- **It's safe to share:** no real data appears in any screenshot.

## 5. Deliver

- **Files:** save the PNG and its HTML source (with the screenshots beside it) in a `promo/` folder outside any repository (the Claude project's files or a scratch folder), or where the owner says, and show the owner the PNG.
- **Repositories:** never commit them to a repository unless the owner asks.
- **Drive (optional):** upload a copy to Drive › Marketing.
- **Posting:** never post it anywhere. Posting is the owner's job.
- **Captions:** if the owner wants a caption, hand off to the gemsforge-posts skill.
