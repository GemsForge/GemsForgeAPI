# @gemsforge/engine

**What it is:** the code every Gem Life app shares to read, draw and save the owner's data. Two apps are drawn with it: the Console (`Console/src`) and the avatar app (`Console/avatar`, [#675](https://github.com/GemsForge/GemsForgeAPI/issues/675)). It is private to this repository and is never published.

## What is inside

| Folder                                        | Holds                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `api.ts`, `types.ts`, `auth/`                 | The HTTP client and the sign-in token.                                           |
| `data/`                                       | TanStack Query keys, reads and writes.                                           |
| `table-kit/`                                  | Property types and the Table, List, Gallery, Board, Calendar and Timeline views. |
| `features/workspace/`                         | Page blocks, linked views, page links, property settings and addresses.          |
| `features/dashboard-cards/`                   | The dashboard cards, their data and their settings.                              |
| `features/menu-bar/`, `bridge/`               | What the Mac host is told, and how.                                              |
| `components/`, `hooks/`                       | Small shared pieces such as loading, errors and stored settings.                 |
| `styles.css`, `design-system/`, `*-shell.css` | The stylesheets the pieces above are drawn with.                                 |

## Use it

**Import by file:** `@gemsforge/engine/<path under src>`, without the extension for code. There is no index file, so a screen loads only what it uses. The path is set in `tsconfig.app.json` and `vite.config.ts`.

**Example:**

```tsx
import { PageBlocks } from "@gemsforge/engine/features/workspace/PageBlocks";

<PageBlocks page={page} />;
```

**The app supplies:** `QueryClientProvider`, `TamaguiProvider`, a router with `/p/:pageId` and `/v/:viewId`, and the stylesheets, imported once.

## Rules

- **Never import an app:** nothing here may reach into `Console/src`, `Console/avatar` or another app. `src/boundary.test.ts` checks it. Take what an app must decide as a prop.
- **Keep an app's own things out:** its shell, routes, menus and screens stay in the app. **Example:** the Console's list of screens is in `src/features/workspace/consoleScreens.ts`.
