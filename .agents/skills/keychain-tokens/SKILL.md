---
name: keychain-tokens
description: Save, create, apply, run with and delete API tokens through the macOS Keychain (GitHub secrets, Cloudflare Workers, a git-ignored .env, a command's environment, new Resend and Cloudflare keys, a guided new GitHub token) in one step, without ever seeing or printing the value. Use whenever the owner has made, copied or pasted a token, asks to save, store, set, rotate, apply, create, revoke or delete one, a command needs a token, or a task needs a token that sits in a file.
metadata:
  layer: core
---
<!-- Managed by GemsForge/platform v0.25.0 (skills/keychain-tokens/SKILL.md). Edit it there, not here. -->

# Keychain tokens

- **What it does:** stores each API token in the macOS login Keychain under a clear name, then puts it where it's used (#216). It also creates keys at Resend and Cloudflare, runs commands with tokens, and deletes them (#269).
- **One step (#289):** `save`, `create` and `new` take `--to` and apply as soon as the token is stored. `new` is the guided GitHub path: it opens GitHub's pre-filled token page and saves the token once the owner copies it.
- **How the value moves:** from the clipboard, a file or a hidden prompt into the Keychain; from there to `gh`, `wrangler` or a git-ignored `.env`, on stdin.
- **What the agent sees:** names, dates and targets only.
- **Never:** read, print, echo or paste a token's value, with `cat`, `grep`, `security … -w` or a script of your own. Not into chat, a commit, an issue or a log. The guard hook blocks `security … -w`, `-g` and `dump-keychain` in your shell calls (#220); the helper runs `security` itself.
- **Token files:** don't open one to look; give its path to the helper.
- **Terminal questions:** never answer the helper's hidden prompt or its yes/no questions yourself; they're for the owner.
- **`--yes`:** only `create` and `delete` take it. Pass it only after the owner said yes in chat to that exact command: the token name, and for `create` the provider, permissions and admin token. A yes for one token never covers another.
- **Clicking Generate yourself:** `new` takes no `--yes`, but you click GitHub's Generate button only after the owner said yes in chat to that token: its name, classic or fine-grained, scopes or permissions, expiry and targets.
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
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: How a token moves through the helper
flowchart LR
  A["Name it"] --> B["Save, create or new, with --to"] --> D["List"]
  B -. "later" .-> C["Apply or exec"] --> D
  B -. "new value" .-> E["Rotate"] --> C
  D -. "no longer needed" .-> F["Delete"]
```

**Caption:** one command stores the token and applies it with `--to`; the value moves only between the Keychain and where it's used, and the agent sees names, dates and targets.

**Helper:** `scripts/token.mjs` in this skill's folder, for example `~/.claude/skills/keychain-tokens/scripts/token.mjs` or `~/.agents/skills/keychain-tokens/scripts/token.mjs`.

1. **Pick the name** with the owner if the service or purpose isn't clear.
2. **Save it,** adding the step 3 `--to` targets to apply it in the same run:
   - **Just copied:** ask the owner to copy the token, then run `node token.mjs save "<name>" --from-clipboard [--to …]`. It clears the clipboard afterwards; add `--keep-clipboard` to leave it.
   - **In a file:** `node token.mjs save "<name>" --from-file <path>`, with `--key VAR` for one line of a `.env`. The helper keeps the file; once `list` shows the token, delete it if the owner asked, or ask first. Never delete a file read with `--key`: it may hold other settings. A link is kept, since the token is in the file it points to.
   - **From another tool:** pipe it, as in `op read … | node token.mjs save "<name>" --stdin`.
   - **Owner at a terminal:** with no source, the helper shows a hidden prompt.
3. **Apply it** with one or more `--to`, on `save`, `create` or `new` so it happens as the token is stored, or later with `apply "<name>" --to …`. If one fails, the token stays saved and the helper names the targets left for `apply`.
   - **Checked first (#301):** every target's form, an `env:` file's name, folder, link and git status, and a `wrangler:` folder, before anything is read, created, opened or stored. GitHub or Wrangler can still refuse it.
   - **GitHub:** `gh:<owner/repo>:<SECRET>[@<environment>]`, a repository or environment secret through `gh secret set`.
   - **Every GitHub repository with it:** `gh:<owner>/*:<SECRET>` sets it in each of the owner's repositories (archived ones left out) that already has that secret. It reads only repository and secret names, and records each repository, so `rotate --reapply` reaches them all.
   - **Cloudflare:** `wrangler:<SECRET>[@<env>][:<folder>]`, a Worker secret through `wrangler secret put`, run in the folder (the current one if you leave it out) with that folder's own Wrangler if it has one. The folder is recorded, so `rotate --reapply` reaches the same Worker from anywhere (#312).
   - **Local file:** `env:<path>:<VAR>`, one line in `.env`, `.env.<name>` or `.dev.vars`, only if git ignores it or it's outside a repository. Links are refused, a value over several lines isn't replaced (#312), and the file is left owner-only.
   - **Run time:** `lookup` prints the `security find-generic-password … -w` command a tool or script runs at run time. Put that command in the tool's config, not its output.
4. **Check:** `node token.mjs list` shows each token's service, account, dates, whether the Keychain has it and where it was applied.
5. **Rotate:** `node token.mjs rotate "<name>" --from-clipboard` (or any source), then `--reapply` to update everywhere it was applied.
6. **Already in the Keychain:** `node token.mjs track "<name>"` adds an existing item to the list without reading it.
7. **Run with tokens:** `node token.mjs exec --env VAR=<name> [--env VAR=<name> …] -- <command> [args]` runs the command with each token as an environment variable, so nothing is written to `.env`. Its output comes back line by line with every value shown as `[redacted]`, and its exit code is kept. **Example:** `node token.mjs exec --env CLOUDFLARE_API_TOKEN="cloudflare/workers deploy" -- npx wrangler deploy`. Never use it to print, encode or copy a value somewhere else: the guard hook blocks `exec` running a shell, inline code (`node -e`, `python -c`) or an environment dump (`env`, `printenv`) (#273). Run the tool or a script file itself.
8. **Create a provider key:** needs an admin token for that provider saved here first (`--using`). Ask the owner, show them the exact command, and run it with `--yes` only on their yes. The new key goes straight into the Keychain; the list records its provider key ID, never its value.
   - **Resend:** `node token.mjs create "resend/<purpose>" --using "resend/<admin>" [--permission sending_access|full_access] [--domain <domain ID>]`. The admin key needs `full_access`; the new key is `sending_access` unless you say otherwise.
   - **Cloudflare:** `node token.mjs create "cloudflare/<purpose>" --using "cloudflare/<admin>" --account <account ID> --permission "Workers Scripts Write" [--permission …] [--zone <zone ID>] [--expires 2027-06-30]`. Makes an account-owned token; the admin token needs **Account API Tokens Write**. Permission names are as the dashboard shows them; zone permissions cover all the account's zones unless `--zone` is given.
9. **Make a new GitHub token:** GitHub has no API for this, so someone clicks Generate in the page: the owner, or you in the built-in browser (step 10). Tell the owner first which page opens, which repositories to pick and that the helper waits up to 10 minutes.
   - **Run:** `node token.mjs new "github/<purpose>" --to gh:<owner/repo>:<SECRET> [--repo <name> …] [--permission contents=read …] [--expires 90] [--owner <user or org>]`. Run it in the background, since it waits for the owner; in the foreground the shell's 10-minute limit can stop it first, so add `--wait 9` there.
   - **Stored versus reached (#295):** the `gh:` target stores the secret; it's often not a repository the token must reach. Name each one it must reach with `--repo <name>` (or `<owner>/<name>`, under the token's owner). The hint names the owner too; if it's the storage repository's owner by mistake, add `--owner`.
   - **Without `--repo`:** the helper names a `gh:` target's repository only when it's under the token's owner. Otherwise it says to pick the repositories the token must reach; ask the owner which.
   - **Example:** a rollout token for GemsForge-LLC kept in GemsForge/platform: `new "github/rules rollout GemsForge-LLC" --owner GemsForge-LLC --repo apps-script --repo tax-client-platform --to gh:GemsForge/platform:RULES_ROLLOUT_TOKEN_GEMSFORGE_LLC`. The page hint says to choose apps-script and tax-client-platform, not platform.
   - **What it does:** opens `github.com/settings/personal-access-tokens/new` pre-filled with the name, a description, the owner (`--owner`, else the first `<owner>/<name>` `--repo`'s, else the first `gh:` target's), the expiry (1–366 days, a date or `none`) and each permission (`<permission>=read|write|admin`). It then waits for a new GitHub token on the clipboard, saves it, clears the clipboard and applies it.
   - **Name and expiry:** put the repository in the purpose when the token serves one repository, such as `github/aura-logbook-api release`. Without `--expires`, GitHub's default (30 days, or the owner's policy) applies.
   - **The owner's part:** under Repository access pick Only select repositories and the repositories the helper names (GitHub can't pre-fill them), check the permissions, click Generate token, click Generate token again in the summary dialog GitHub shows, then Copy.
   - **Organization tokens:** an organization may have to approve a fine-grained token before it works; the secret is set either way.
   - **Options:** `--no-open` prints the link instead of opening it; `--wait <minutes>` changes the wait (up to 60); `--description` replaces the default. A token already on the clipboard when it starts, or text that isn't a GitHub token, is passed over.
   - **Classic token:** for what fine-grained tokens can't reach, such as a Projects board owned by a user account: `node token.mjs new "github/<purpose>" --classic --scope repo --scope project --to gh:<owner>/*:<SECRET>`. It opens `github.com/settings/tokens/new` with the scopes and the note; pick the expiry in the page.
10. **Generate it in the browser:** in the built-in browser pane, only after the owner's yes in chat to that token.
    ```mermaid
    %%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
    %% title: You generate a GitHub token without seeing it
    flowchart LR
      A["Owner signs in to GitHub"] --> B["Owner says yes in chat"] --> C["Run new --no-open in background"]
      C --> D["Open link, click Generate"] --> G["Summary: click Generate again"] --> E["find Copy token, click ref"] --> F["Helper saves and applies"]
    ```
    **Caption:** after Generate the page shows the token, so you click Copy by its reference and never look at the page.
    - **Sign-in:** the owner signs in to GitHub in the built-in browser pane once (it stays signed in), and answers any passkey, two-factor or sudo prompt. Never type a password or code.
    - **Run and open:** run `new … --no-open` in the background; the line starting `Open GitHub's new` has the link. Open it in the pane, and set the expiry, the repository access and anything else you agreed with the owner.
    - **Click Generate:** one click, with no screenshot in the same batch. From then on use only `find` and clicks by `ref`.
    - **Summary dialog:** GitHub then shows a summary of the token's access with a second Generate token button (seen on 21 Dec 2026). `find "Generate token"` and click the dialog's `ref`; the token isn't on the page yet, but take no screenshot anyway.
    - **After the second Generate:** take no screenshot, zoom, `read_page` or `get_page_text` of that page; the token is on it. Use `find` with exactly "Copy token" (a wider query can match the token) and click its `ref`; if nothing matches, ask the owner to click Copy.
    - **Copy button:** its accessible name is exactly "Copy token" (seen on 21 Dec 2026). Once it's clicked, the helper saves and applies the token; then leave the page.
    - **If the helper keeps waiting:** the pane's copy may not have reached the clipboard. Ask the owner to click Copy in the pane; don't look at the page to check.
    - **If the value shows anyway** (in a `find` result or any output): don't repeat it, and tell the owner to rotate the token.
11. **Delete:** `node token.mjs delete "<name>"` removes it from the Keychain and the list, after the owner's yes (`--yes`). It names the GitHub, Wrangler or `.env` places that still hold the token. Add `--revoke` to revoke a key that `create` made at its provider first; if revoking fails, nothing is deleted.

## What create covers
| Provider | `create` | Otherwise |
|---|---|---|
| **Resend** | Yes: API keys | – |
| **Cloudflare** | Yes: account-owned API tokens with account or zone permissions | User-owned tokens, R2-bucket or user permissions: make them in the dashboard, then `save --from-clipboard` |
| **GitHub** | No: GitHub has no API to create personal access tokens | `new "github/<purpose>" --to …` (add `--classic --scope …` for a classic token) opens the pre-filled page; the owner, or you in the built-in browser after their yes, clicks Generate and Copy, and the helper saves and applies it |
| **Others** (OpenAI and the rest) | Not yet | Make the key in the provider's dashboard, copy it, then `save --from-clipboard --to …` |

## Examples (one step each)
- **Copied Cloudflare token to GitHub:** the owner just copied it; `node token.mjs save "cloudflare/workers deploy" --from-clipboard --to gh:GemsForge/platform:CF_API_TOKEN`.
- **New Resend key to a Worker:** after the owner's yes to this exact command, `node token.mjs create "resend/newsletter" --using "resend/admin" --to wrangler:RESEND_API_KEY:workers/newsletter --yes`.
- **Shared classic token for Projects:** `node token.mjs new "github/projects sync" --classic --scope repo --scope project --to gh:GemsForge/*:PROJECTS_TOKEN`; next time, `rotate "github/projects sync" --from-clipboard --reapply`.
- **New GitHub token for one repository:** `node token.mjs new "github/ui publish" --to gh:GemsForge/ui:PUBLISH_TOKEN --permission contents=write --expires 90`.
- **Token kept elsewhere:** `node token.mjs new "github/rules rollout GemsForge-LLC" --owner GemsForge-LLC --repo apps-script --repo tax-client-platform --to gh:GemsForge/platform:RULES_ROLLOUT_TOKEN_GEMSFORGE_LLC`.

## Good to know
- **Secret files:** the boundary asks before an agent opens `.env`, `*.pem` and similar files (#214). The helper reads a file you name so that you don't have to.
- **macOS prompts:** the first time `security` reads an item another app made, macOS may ask the owner to allow it. That's the owner's call.
- **Codex:** its sandbox can block the Keychain, the clipboard, the browser and the network; then `save`, `apply`, `exec`, `create`, `new` and `delete` need the owner's approval to run outside it.
- **Rotating a created key:** `rotate` stores a new value; the old provider key stays active until it's revoked in the dashboard.
- **Values it can't take:** spaces, quotes, backslashes or non-ASCII characters, or more than 3000 characters. Store those with Keychain Access, then `track`.
- **Other systems:** macOS only for now.
