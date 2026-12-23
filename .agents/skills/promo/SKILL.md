---
name: promo
description: Make a square GemsForge-branded promo graphic that celebrates a new feature, built from real app screenshots. Use for promo post, launch graphic, announce this feature or social image requests.
metadata:
  layer: brand
  plugin: gemsforge-promo/gemsforge-promo
---
<!-- Managed by GemsForge/platform v0.25.0 (skills/promo/SKILL.md). Edit it there, not here. -->

# GemsForge feature promo

- **What this is:** the procedure every agent (Claude Code, Codex or another) follows to make a GemsForge feature promo graphic. It never posts anything: posting is the owner's job.
- **Pair:** the owner's Claude account has the same skill as the `gemsforge-promo` upload; this copy is the source (#224). Change both together until the upload is removed.
- **What it makes:** one 1080×1080 PNG (rendered at 2x) that announces a feature. A large, real image of the product leads, with the new feature highlighted, the GemsForge logo and company name, and very few words on the GemsForge greens.
- **First example:** the Aura shared dev console promo (17 Dec 2026).

## Owner's criteria (21 Dec 2026)

**Decided:** every promo meets all four (owner decision, 21 Dec 2026, #308). They win over any other line in this skill.

- **Picture first:** the product image fills most of the card, and the new feature stands out with a glowing border, sparkles or a NEW badge on it.
- **Very few words:** one headline of about six words. No feature list, descriptions or tagline. Words inside the screenshot don't count.
- **Logo and company name, always:** the GemsForge logo and the name "GemsForge" are easy to read at phone size. The web address alone doesn't count as the name.
- **Made for email or text:** it reads clearly at 390px wide, and comes with a JPG under about 500 KB.
- **Example:** the Budget Tracker 1.12 card shows the Investments and Federal Loans tabs with a glow, sparkles and NEW badges, under the headline "Track investments *and* loans."

## 1. Gather

- **Feature facts:** take them from the merged story or PR. Never invent a capability.
- **Release state:** check it and word the graphic to match. If the feature is not on production, use the tag **New**, never "Now live".
- **Screenshots:** reuse the story's verify-ui evidence (desktop 1280×800 and phone 390×844, light) when it exists. Otherwise run the app locally on synthetic data and capture both views.
- **Crop:** take the new feature's title and main cards, so the numbers read at phone size. Never use a whole page.
- **Safe shots:** never use real names, emails, tokens or account IDs. Look at each shot before using it.
- **Logo:** use the transparent 1024px `gemsforge-logo-1024.png` (Drive › Brand Kit), or the data URI in the visuals skill at `dashboard/logo.datauri.txt` for small sizes. Place it straight on the green background, never on a white tile (owner request, 21 Dec 2026).

## 2. Build the HTML (fixed 1080×1080 page)

- **Background:** `radial-gradient(circle at 78% 18%, #365e3c 0%, #365e3c 30%, #1f2a22 100%)` with a faint white 40px grid (5% opacity).
- **Top bar:**
  - **Logo:** about 118px, with no tile or background behind it.
  - **Name:** "GemsForge" in Georgia/Gelasio bold 46px, with the product name below it in Comfortaa 21px, `#e3ede4`.
  - **Site:** gemsforge.com in Georgia, right-aligned.
- **Headline:** Georgia/Gelasio bold 62px in white, about six words, on one line if it fits. Put one word in italic `#e3ede4`. Example: "Track investments *and* loans."
  - **Say what it is:** someone who has never heard of the feature can tell what it is from the headline (owner correction, 22 Dec 2026, #316). **Example:** "Meet your *AI* life coach.", not "Plans that *fit* your real life."
- **Product image:** one or two large screenshots, about 880px wide, tilted 1 to 2 degrees. Never show a real hostname.
- **Highlight on the new feature:**
  - **Glow:** a white border with an outer `#e3ede4` glow (`box-shadow: 0 0 70px 14px #e3ede4`).
  - **Sparkles:** a few white four-point stars at its corners.
  - **Badge:** NEW in `#365e3c` on white, beside the feature's title and never over other text.
- **Phone (only if it is part of the news):** the phone screenshot in a `#1f2a22` bezel (28px radius), overlapping the bottom right corner. It never covers the feature's title or main numbers.
- **Fonts:** Comfortaa and Gelasio come from Google Fonts. Georgia is listed first in the font stack.
- **Colours:** only `#1f2a22`, `#365e3c`, `#5f6b66`, `#f4f4f2`, `#ffffff` and `#e3ede4`. Never add an off-palette tint, such as a lighter green for a gradient.
- **No screenshot available:** tell the owner and say what is needed to get one. A promo without the product image doesn't meet the criteria.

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
- **Nothing overflows:** no text overflows or is cut off, and nothing overlaps the headline or the feature's title. If it does, shrink the type, don't crop.
- **It meets the owner's criteria:** the picture leads, the new feature is highlighted, the logo and "GemsForge" are easy to read, and the words are few.
- **It's readable:** view it at 390px wide as well; labels are readable at phone size, so cut words before you shrink them. The owner prefers few words.
- **Colours match:** only palette colours are used, and the tag matches the release state.
- **It's safe to share:** no real data appears in any screenshot.

## 5. Deliver

- **Files:** save the PNG, a 1080px JPG copy (quality 90) for email and text, and the HTML source (with the screenshots beside it) in a `promo/` folder outside any repository (the Claude project's files or a scratch folder), or where the owner says, and show the owner the image.
- **Repositories:** never commit them to a repository unless the owner asks.
- **Drive (required):** upload the PNG and the JPG to Drive › Marketing, with "promo" in both file names. The work recap email shows new promos from that folder, and it can't read files on a computer (owner request, 22 Dec 2026, #316). **Example:** `budget-tracker-1.12-promo.jpg`.
- **No Drive access:** say so and give the owner the files to upload.
- **Posting:** never post it anywhere. Posting is the owner's job.
- **Captions:** if the owner wants a caption, hand off to the posts skill.
