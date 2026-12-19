---
name: keychain-tokens
description: Save API tokens in the macOS Keychain and apply them to GitHub secrets, Cloudflare Workers, a git-ignored .env or a run-time lookup, without ever seeing or printing the value. Use whenever the owner has made, copied or pasted a token, asks to save, store, set, rotate or apply one, or a task needs a token that sits in a file.
metadata:
  layer: core
---
<!-- Managed by GemsForge/platform v0.24.0 (skills/keychain-tokens/SKILL.md). Edit it there, not here. -->

# Keychain tokens

- **What it does:** stores each API token in the macOS login Keychain under a clear name, then puts it where it's used (#216).
- **How the value moves:** from the clipboard, a file or a hidden prompt into the Keychain; from there to `gh`, `wrangler` or a git-ignored `.env`, on stdin.
- **What the agent sees:** names, dates and targets only.
- **Never:** read, print, echo or paste a token's value, with `cat`, `grep`, `security … -w` or a script of your own. Not into chat, a commit, an issue or a log. The guard hook blocks `security … -w`, `-g` and `dump-keychain` in your shell calls (#220); the helper runs `security` itself.
- **Token files:** don't open one to look; give its path to the helper.
- **Terminal questions:** never answer the helper's hidden prompt or its delete question yourself; they're for the owner.
- **If a value shows up anyway:** don't repeat it, and tell the owner to rotate that token.

## Name every token
**Format:** `<service>/<purpose>`, such as `cloudflare/workers deploy`, `github/actions release` or `resend/inbox agent`.

| Part | Rule | Stored as |
|---|---|---|
| **Service** | The provider, lower case: `cloudflare`, `github`, `resend`, `openai` | Keychain service `gemsforge-<service>` |
| **Purpose** | What this token is for, in a few words | Keychain account `<purpose>` |

**Example:** the notebook token is `notebooks/notebook MCP bridge`: service `gemsforge-notebooks`, account `notebook MCP bridge`.

## Steps
```mermaid
flowchart LR
  A["Name it"] --> B["Save"] --> C["Apply"] --> D["List"]
  B -. "new value" .-> E["Rotate"] --> C
```

**Caption:** the value moves only between the Keychain and where it's used; the agent sees names, dates and targets.

**Helper:** `scripts/token.mjs` in this skill's folder, for example `~/.claude/skills/keychain-tokens/scripts/token.mjs` or `~/.agents/skills/keychain-tokens/scripts/token.mjs`.

1. **Pick the name** with the owner if the service or purpose isn't clear.
2. **Save it:**
   - **Just copied:** ask the owner to copy the token, then run `node token.mjs save "<name>" --from-clipboard`. It clears the clipboard afterwards; add `--keep-clipboard` to leave it.
   - **In a file:** `node token.mjs save "<name>" --from-file <path>`, with `--key VAR` for one line of a `.env`. The helper keeps the file; once `list` shows the token, delete it if the owner asked, or ask first. A link is kept, since the token is in the file it points to.
   - **From another tool:** pipe it, as in `op read … | node token.mjs save "<name>" --stdin`.
   - **Owner at a terminal:** with no source, the helper shows a hidden prompt.
3. **Apply it** with one or more `--to`:
   - **GitHub:** `gh:<owner/repo>:<SECRET>[@<environment>]`, a repository or environment secret through `gh secret set`.
   - **Cloudflare:** `wrangler:<SECRET>[@<env>][:<folder>]`, a Worker secret through `wrangler secret put`, run in the folder.
   - **Local file:** `env:<path>:<VAR>`, one line in `.env`, `.env.<name>` or `.dev.vars`, only if git ignores it or it's outside a repository. Links are refused, and the file is left owner-only.
   - **Run time:** `lookup` prints the `security find-generic-password … -w` command a tool or script runs at run time. Put that command in the tool's config, not its output.
4. **Check:** `node token.mjs list` shows each token's service, account, dates, whether the Keychain has it and where it was applied.
5. **Rotate:** `node token.mjs rotate "<name>" --from-clipboard` (or any source), then `--reapply` to update everywhere it was applied.
6. **Already in the Keychain:** `node token.mjs track "<name>"` adds an existing item to the list without reading it.

## Good to know
- **Secret files:** the boundary asks before an agent opens `.env`, `*.pem` and similar files (#214). The helper reads a file you name so that you don't have to.
- **macOS prompts:** the first time `security` reads an item another app made, macOS may ask the owner to allow it. That's the owner's call.
- **Codex:** its sandbox can block the Keychain; then `save` and `apply` need the owner's approval to run outside it.
- **Values it can't take:** spaces, quotes, backslashes or non-ASCII characters, or more than 3000 characters. Store those with Keychain Access, then `track`.
- **Other systems:** macOS only for now.
