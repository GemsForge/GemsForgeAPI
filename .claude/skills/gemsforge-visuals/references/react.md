<!-- Managed by GemsForge/platform v0.20.1 (skills/gemsforge-visuals/references/react.md). Edit it there, not here. -->
# Visual assets that are code (React + TypeScript)

**When this applies:** a chart, diagram, card, social graphic, slide or mockup that lives in an app or is generated from code. Static diagrams for docs, PRs and Notion use Mermaid instead (see `../SKILL.md`).

## 1. Rules

| Rule | Pass when |
|---|---|
| **Stack** | React with strict TypeScript (`.tsx`), the owner's default for building assets. No plain JS, no other framework, unless the project's `STACK.md` says otherwise |
| **Components first** | Use `@gemsforge/ui` components (`Card`, `BannerHeader`, `Tag`, `TagGroup`, `Button`, `AppShell`, `Icon`, `Dialog`) before writing a new one. A new shared piece is a GemsForge/ui story, not a local copy |
| **Tokens, not hex** | Colours, fonts, radii and spacing come from `@gemsforge/tokens` CSS variables (`--ink`, `--muted`, `--accent`, `--surface`, `--bg`, `--tint`, `--ok`, `--warn`). Raw hex fails review (AGENTS block, "UI: raw hex colours") |
| **Themes** | Works in light and dark: read the tokens at render time, never a fixed palette |
| **Fonts** | Headings Georgia (`--font-heading` where a theme sets it); body from the product theme. Exported images for documents use Comfortaa body, as in the Mermaid theme |
| **Diagrams in apps** | `templates/BrandMermaid.tsx`: Mermaid themed from tokens, with a bold title, caption and an accessible name |
| **Charts** | Series colour order: `--accent`, then `--muted`, then `--tint` fills; status uses `--ok` and `--warn` with a word or icon, never colour alone. Follow `standards/accessibility.md` |
| **Evidence** | A visible change runs the `verify-ui` skill (screenshots, axe, demo video) |

## 2. Highlight key in code

| Meaning | Docs colour | Token in apps |
|---|---|---|
| **Decided / done** | `#e3ede4` | `--tint` or `--ok-bg` |
| **To do / waiting** | `#fdf3c4` | `--warn-bg`, plus a dashed border or "To do" word |
| **Lead element** | `#365e3c` | `--accent` with `--on-accent` text |
