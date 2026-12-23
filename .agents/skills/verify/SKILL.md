---
name: verify
description: Run GemsForgeAPI + Console against an isolated database copy to observe API and Console changes at runtime.
---

# Verify GemsForgeAPI changes at runtime

Never point verification at the personal dev database. Use a copy.

## Isolated API

```bash
S=<scratch dir>; mkdir -p $S/backups $S/assets
sqlite3 <source.sqlite> ".backup '$S/verify.sqlite'"   # consistent copy, WAL-safe
swift build
GEMLIFE_ENVIRONMENT=dev DATABASE_PATH=$S/verify.sqlite ASSET_DIRECTORY=$S/assets LIVE_DATABASE_BACKUP_DIRECTORY=$S/backups \
LOCAL_AUTH_USERNAME=verifier LOCAL_AUTH_PASSWORD=<throwaway> \
GEM_LIFE_OPERATOR_ACCOUNT_ID=<Hubs.AccountID from the copy> \
.build/debug/GemsForgeAPI serve --hostname 127.0.0.1 --port 8191
```

- `GEMLIFE_ENVIRONMENT=dev` makes the API read `DATABASE_PATH`; a `fit` or `prod` value inherited from the shell would make it read `DATABASE_PATH_FIT` or `DATABASE_PATH_PROD` instead.
- Operator account: `select AccountID from Hubs` in the copy, so the session owns the existing Hub's data.
- Sign in: `POST /auth/local {username,password}` → `sessionToken`; send as `Authorization: Bearer`.
- Table drop: `POST /live-schema/tables/<T>/drop-preview` then `POST .../drop {confirmationToken, typedTableName}`.
- Notion preview (`GET /notion-import/preview`) needs `NOTION_API_KEY`, and the base URL is fixed to api.notion.com, so it can't be faked server-side. Without the key the Console shows "Notion import is not configured".

## Console against the isolated API

Vite config that reuses `Console/vite.config.ts` and rewrites every `server.proxy` target to `http://127.0.0.1:8191`. Don't rely on `VITE_API_TARGET` alone: when `.build/gemlife-api-port` exists, the stock config sends requests to the port in that file (the owner's running API), whatever `VITE_API_TARGET` says. Add a temporary `.claude/launch.json` entry (port 5183) and remove it afterward; the file's working copy has no trailing newline.

- Pages: `/import` (Notion preview + CSV report), `/schema/<Table>` (collection views, workspace autosave).
- Autosave evidence: count `PUT /table-views/<T>/<ViewType>/workspace-state` lines in the API log (debounced 250 ms; no save on reload hydration).
- CSV report: intercept `URL.createObjectURL` and `HTMLAnchorElement.prototype.click` in the page, then read the blob text.
