# Gem Life Console design brief

Read this whole file before designing any Gem Life Console screen. It overrides default layout habits.

**Where it lives:** since #675 the rooms are an app of their own, the avatar app (`Console/avatar`), beside the Workspace. "Console" in this brief still means the rooms.

**Scope:** the Console is the set of rooms (My Space, Create My Gem, Health and Wellness) drawn over your data. The Workspace (tables, records, Schema Builder) keeps the rules in [Console/DESIGN_SYSTEM.md](../Console/DESIGN_SYSTEM.md).

**Workspace wireframes:** the Workspace's approved screens are drawn in [wireframes.md](wireframes.md).

**Source:** [Gem Life Console visual direction](https://docs.google.com/document/d/11ghpofiJElv6o8SV6soiH-F0XaIbR_JUhnWq_3pRF6I/edit), called "the direction doc" below. Words in **bold** are shared vocabulary (see the glossary).

### Decided vs proposed

Only these are the owner's decisions:

| Area | Decision | Owner's words or record | Where decided |
|---|---|---|---|
| **3D** | The avatar alone is live 3D, in Create My Gem. Rooms are rendered images with real HTML buttons and panels on top, and a List view. | "3D avatar only" | 16 Dec 2026, [#621](https://github.com/GemsForge/GemsForgeAPI/issues/621) and the direction doc's Decisions |
| **Look** | Stylised avatar, warm lit rooms and soft translucent panels, in a Sims 4-style look made from our own art. | "a stylised, Sims 4-style look, but never EA assets, a Plumbob-like diamond or a copied HUD" | 13 Dec 2026, direction doc; restated 16 Dec 2026 in [#629](https://github.com/GemsForge/GemsForgeAPI/issues/629) |
| **My Space room** | The rendered living room: L-shaped standing desk, ergonomic chair, American flag, diploma, mirror, black rolling bag and a clear front door. The phone room is arranged for a tall screen and keeps the mirror. | "Sure , I think this is fine" | 25 Dec 2026, [#776](https://github.com/GemsForge/GemsForgeAPI/issues/776) |
| **Backgrounds** | Plain palette gradients in rooms whose render doesn't exist yet. The 8 landscape theme covers are never used here. | "never use the 8 landscape theme covers in Console work" | 13 Dec 2026, direction doc; restated 16 Dec 2026 in #629 |
| **Numbers** | Every number shows its source: `measured`, `you-logged` or `your-target`. | "no invented scores" | 16 Dec 2026, #629; enforced by [the schemas](../schemas/gem-life/README.md) |
| **AI and privacy** | Everything works without AI. No personal data in code, fixtures or screenshots. | "everything works without AI" | 16 Dec 2026, #629 |

Everything else in this brief is **proposed**. Treat proposals as defaults the owner may still change; never describe them as the owner's choice.

## 1. What the Gem Life Console is

- **Purpose:** a warm, personal way into data you already keep. Each room opens pages, records and logs from the Workspace.
- **Audience:** one person, the owner, on their own Mac. Tablet and phone browsers come later with hosting ([#581](https://github.com/GemsForge/GemsForgeAPI/issues/581)).
- **Main job:** see what matters today and open it in one step.

## 2. Signature elements

- **Objects as navigation:** things in the room are the menu. **Example:** the bookshelf opens ForgeKeeper.
- **Your Gem:** the avatar stands in each room as a still image and turns in live 3D in Create My Gem. Its outfit suits the room. **Example:** athletic wear in Health.

## 3. Mood, in priority order

Proposed:

1. Warm and lived-in
2. Personal and celebratory
3. Calm and uncluttered

## 4. Brand

- **Theme:** Gem Life, a product theme. It maps semantic tokens and never redefines the GemsForge brand layer.
- **Header mark:** our own gem badge sits in the header, in champagne gold. It is never green and never floats over the avatar.

## 5. Tokens

The palette comes from the direction doc. The role and opacity of each colour are proposed.

### Colour

| Name | Value | Role |
|---|---|---|
| **Forest** | `#173526` | Panel fill and the dark end of gradients |
| **Champagne gold** | `#D5B66C` | Panel edge, gem badge and source tags |
| **Lime** | `#A8E83C` | Selected state and focus on forest |
| **Cream** | `#E6DFC9` | Text on forest and the light end of gradients |
| **Charcoal** | `#303A35` | Text on cream |

**Contrast:** calculated with the WCAG 2 formula. Normal text needs 4.5:1; large text and control edges need 3:1.

| Pair | Ratio | Use for |
|---|---|---|
| **Cream on forest** | 10.02 | All text |
| **Lime on forest** | 9.07 | Text, selection, focus ring |
| **Gold on forest** | 6.82 | Text and edges |
| **Charcoal on cream** | 8.84 | All text |
| **Gold on cream** | 1.47 | Never text or a control edge |
| **Lime on cream** | 1.10 | Never text or a control edge |
| **Forest on charcoal** | 1.13 | Never |

### Translucent panels

- **Fill:** forest at 90% opacity or more wherever there is text. **Worst case:** over a pure white picture, 90% gives cream 7.39, lime 6.69 and gold 5.03.
- **Limit:** gold text drops to 4.28 at 85%, so don't go lower than 90%.
- **Edge:** one 1 px champagne-gold line.
- **Reduced transparency:** use solid forest when the person's system asks for it.
- **Beside or under a room:** no box. My Space's Today, Focus, Moodlets and Your numbers are open text under a thin rule, in the page's own light colours. **Why:** the owner found the filled cards "blocky" (31 Dec 2026, [PR 837](https://github.com/GemsForge/GemsForgeAPI/pull/837)). The exact style is proposed.
- **Icons in those panels:** every heading, chip and measure has a small line icon, and rows stay short so a phone scrolls less. **Why:** "So much scrolling and not enough icons" (owner, 31 Dec 2026, PR 837). An icon is decoration beside a name. A chip shows its source as an icon, with the words for screen readers and on hover; numbers keep the words.

### Type, shape and motion

- **Type:** Avenir Next through `--gem-font-family`, in the existing 12 to 30 px scale. No serif.
- **Shape and space:** the existing radii (8 and 16 px) and spacing (8, 12, 24 and 32 px).
- **Motion:** the existing 120, 180 and 240 ms timings. No idle motion when reduced motion is on.

**In code:** add these as semantic tokens in the shared Tamagui config and `styles.css`, never as raw hex in a component.

## 6. Layout principles

- **Desktop:** the scene leads, with one panel beside it.
- **Tablet:** the scene on top and the panels below, with the same objects.
- **Phone:** the menu is one row of icons with short names. Then a tall version of the room with its ceiling and front floor cut off, a row of object chips, and the panels, so Today starts on the first screen (owner: "Shorten menu and room", 31 Dec 2026, PR 837). Every target is at least 44 px. List view is one tap away.
- **Create My Gem:** section rail on the left, avatar in the centre on a lit platform, choices on the right, Back and Next at the bottom.
- **Keyboard:** Tab moves between objects in the scene's own order, and Enter opens one.
- **List view:** shows every object and its purpose without the picture.

## 7. Do / Never

### Do

- **Make each object a real button or link** with its name as text.
- **Put the source beside each number.** **Example:** "6 of 8 cups · you logged".
- **Say when something is empty or not set up,** and what to do next.
- **Light deep skin warmly,** with a gold rim light, so it never looks grey.
- **Draw devices plain,** without logos.

### Never (owner's decisions)

- **EA assets,** in any form.
- **A Plumbob-like diamond.**
- **A copied Sims HUD.**
- **The 8 landscape theme covers** in Console work.
- **Invented scores.**
- **Live 3D rooms.** Only the avatar is live 3D.
- **A feature that needs AI** to work.
- **Personal data** in code, fixtures or screenshots.

### Never (proposed)

- **Currency, levels, XP or speed controls.** The HUD schema already refuses them.
- **A percentage that no device measured.** The HUD schema already refuses it.
- **Anything floating over the avatar's head.**
- **Purple light** in Health. Use warm daylight.
- **Brand logos** on devices, cars or books.
- **Colour as the only sign** of a state.

## 8. References

- **Liked:** the owner's three concept images and the mockups, in the [direction images folder](https://drive.google.com/drive/folders/1Qho7whsngcHEyl5NJGKcXPrEh5RVbaBZ).
- **Rejected:** the 8 landscape theme covers (13 Dec 2026).
- **Contracts:** [schemas/gem-life](../schemas/gem-life/README.md).

### Still open

- **To do:** the owner decides whether Apple device names stay in the product or become plain devices. Until then, use plain devices.
- **To do:** the owner reacts to the proposed panel and palette roles once My Space shows them on a real screen.

## 9. Glossary

- **Scene or room:** a rendered picture with clickable objects. **Example:** My Space.
- **Object:** something in a scene that opens a page, a panel or another scene.
- **Hotspot:** the area of the picture an object covers, written by the Blender script.
- **HUD:** the panels drawn over a room.
- **Source tag:** `measured`, `you-logged` or `your-target`, shown beside a number.
- **List view:** the same objects as a plain list.
