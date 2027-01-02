# GemsForge project agent context

<!-- gemsforge:agents-block:start v0.29.0 (managed by GemsForge/platform; edit it there, not here) -->
## GemsForge shared rules

These rules apply in every GemsForge repository and to every AI agent (Claude Code, Codex or any other). The project section of this file adds local facts: stack, commands, environments, release branch. Where the two differ, the **project section wins** for local facts, and **this block wins** for safety and approval boundaries.

Source of truth: [GemsForge/platform](https://github.com/GemsForge/platform). Paths such as `standards/…`, `agents/…` and `decisions/…` in this block and in `.github/agents/` refer to that repository, not this one. Installed copies of the agent roles live in `.github/agents/`.

### Roles
The lead agent owns story creation, planning, implementation, review and the staging merge. Builder and Reviewer are responsibilities the lead may perform in separate passes. Subagents may help when available and authorized. The lead remains responsible for delivery. The owner reviews staging and authorizes production releases. The Scrum Master remains an automation (decisions/0012).
- **Read the role files:** use the Builder and Reviewer instructions for their respective passes. A separate reviewer session is optional.
- **Skills** named in this block (`refine-story`, `verify-ui`, `design-brief`, `setup-repo-board`, `visuals`, `email`, `docs`, `posts`) are folders with a `SKILL.md`: `.agents/skills/<name>/` for Codex and `.claude/skills/<name>/` for Claude Code, whichever exists. If your tool doesn't load skills, open the `SKILL.md` and follow it.
- **Platform paths** (`standards/…`, `decisions/…`, `agents/…`) aren't in this repository. GemsForge/platform is public: read them at `https://github.com/GemsForge/platform/blob/staging/<path>`. The rules you need every time are in this block.

### How the owner works: Earned structure
- **Philosophy:** the workspace starts as plain chat and gains structure only when a need has proved it is real (owner decision, 18 Dec 2026, `decisions/0015`).
- **Five principles:** files, not memory; earn it by repeating it; one copy, every tool; machines guard the must-nevers; fresh eyes, and retire one to add one.
- **Before adding a piece:** before adding a rule, setting, skill, hook, agent or automation, use the decision path and the 11-slot schema in `standards/ai-workspace.md` to pick the smallest tool that fits, and say which slot it fills.

### Work only from a story
- Every change starts from a GitHub issue. The owner gives the goal, in a story or in plain words in a chat; when the owner gives it in words, the agent writes the story itself (**Story**, **Outcome**, optional **Acceptance criteria** and **Notes**, the default Story template in GemsForge/.github), quotes the owner's request in Notes, and goes ahead without asking for approval of the story. Create stories with this repository's story script (for example `scripts/create-github-story.mjs`; check the path, some repositories use `Scripts/`) where it has one, otherwise with `gh issue create`.
- **Story and PR metadata:** every story carries the type label (`feature`, `fix`, `documentation`, …) matching its title, a scope label, this repository's own milestone and the owner as assignee, and joins this repository's Project when it has one. Its PR gets the same (the sync workflow copies them from the story). Check them right after creating the story and again after opening the PR; a missing one is a blocker, not a follow-up.
- **Plan before work:** before creating the story's branch, the agent appends a `## Plan` section to the issue (Scope, Non-goals, Acceptance criteria, Verification, Risks, Delivery checks, Relationships) using the `refine-story` skill. A story without a Plan is not `Ready`, and no branch is created for it. A story with a Plan is `Ready` without the owner: the Builder sets `Ready` itself and starts it without waiting (owner decision, 12 Dec 2026, `decisions/0003`). Only a `Decision needed` item under Risks holds a story for the owner. Never rewrite the owner's sections; stories in the older full layout already count as planned.
- **Ask only when unclear** (owner decision, 12 Dec 2026, `decisions/0006`): if a story's goal, scope or acceptance is unclear, ask the owner before writing the Plan, and list the question under Risks as `Decision needed` so the story waits for the answer. Otherwise write the Plan and start without asking for approval of it.
- **Start from the latest `staging`:** before you plan, and again before you create the branch, fetch and pull the latest `staging` (the default branch where there is no `staging`). Confirm the story still applies: it isn't already done, recent merges haven't made it obsolete, and it doesn't conflict with recent merges or open PRs. If it fails any of these, stop and tell the owner instead of building.
- Branch from `staging` (the default branch where a repository has no `staging`) as `<type>/<KEY>-<issue>-<short-description>` (for example `feat/PORT-399-add-release-button`). Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`.
- Commit subjects and PR titles: `type(scope): KEY-issue imperative description` (for example `feat(dashboard): PORT-399 add release button`). KEY is this repository's project key from `standards/project-keys.md`. The PR body still includes `Closes #<issue>`, because GitHub only closes issues from the `#` form.
- **Chat titles** (owner request, 17 Dec 2026): when a chat starts, and again once its story is known, make sure its title is `[KEY-<issue>] topic` (`[GFOPS] topic` for work with no repository). If it isn't, rename it with the `rename-chat` skill without asking. If your tool can't rename its chat, put the correct title on its own line in your first reply.
- **Resolved chats** (owner request, 17 Dec 2026, #185): whenever you resolve a chat or thread, yours or one you close for the owner, put `✅ ` in front of its title in the same step with the `resolve-chat` skill, without asking. If your tool can't rename the chat, put the `✅` title on its own line in your last reply. When a resolved chat reopens (owner request, 17 Dec 2026, #188), remove the leading `✅ ` from its title in the same step, without asking.
- Never commit to a default or release branch directly. Never force-push, rewrite shared history or delete branches you did not create.
- **No AI attribution on GitHub**: no AI co-author trailers, session links, signatures or "generated by" lines in commits, PRs, issues or comments, and no AI name as commit author. Commit as the repository owner's git identity.
  - Claude Code: `.claude/settings.json` sets `"attribution": {"commit": "", "pr": "", "sessionUrl": false}` (the platform installer adds it).
  - **Cloud first (owner decision, 12 Dec 2026):** work runs in cloud sessions, not on the owner's laptop. Where a cloud environment appends a footer to issues, PRs, comments or reviews that the agent can't remove, go ahead anyway; don't route the write through the owner's machine. The footer-cleanup workflow in GemsForge/.github removes those footers (GemsForge/.github#23). Commits must still carry no attribution.

### Lifecycle and approvals
- The shared sync workflow (GemsForge/.github) sets Project status from repository state: an issue branch is `In progress`, an open PR and its story are `In review`, an approved review is `Approved`, and a merged PR and its closed story are `Done`.
- **Review before merging.** The lead runs a distinct review pass or delegates it to a subagent. Read the issue and current diff afresh, map each acceptance criterion to evidence, check security and repository rules, run relevant checks, fix findings and retest. Record findings, checks and the verdict on the PR. Use the existing QA-PP verdict format when GitHub cannot record native approval.
- **Merge into staging.** Once the review approves and CI is green, the lead merges with a merge commit and verifies the issue closes. No owner sign-off is needed for staging.
- **Open PRs ready and keep going** (owner request, 15 Dec 2026, `decisions/0013`): open a story PR ready for review, never as a draft, unless a `Decision needed` item blocks it. Then review and merge it. A tool whose task ends when the PR opens (Codex) leaves it ready: the scheduled PR finisher (`agents/automations/pr-finisher.md`) reviews, fixes and merges it in a new session.
- **The owner reviews `staging`** and approves production. Bugs the owner finds there go back to an agent as a new or reopened story.
- **Always require explicit human approval for:** merging release PRs into `master`/`main`, releasing or deploying, closing issues other than through a merged story PR, Project or milestone changes (except the sync workflow's moves, the Builder setting a new story's milestone and Project, and the Builder setting a planned story to `Ready`), branch protection, Actions secrets or variables, credentials, production data, destructive migrations or cleanup, new major dependencies, and changes to shared policy.
- A story PR runs through to its `staging` merge, then ends with a delivery report. An approval in one context does not carry over to the next.

### Release flow (every repository)
- **Story branch → `staging` → release PR → `master`.** Story PRs always target `staging`. Production changes only through a release PR into `master`, opened from a `chore/<KEY>-<issue>-release-<date>` branch cut from `staging` (the shared branch policy rejects a PR straight from `staging`). See `standards/git-and-release.md`.
- Never open a story PR into `master`.
- Merged is not deployed, and deployed is not accepted. Report each state separately, with evidence.

### Build and verify (see `standards/testing.md`)
- Inspect before you build: README, this file, the story, the architecture, existing components and utilities. Extend what exists; don't add a parallel version.
- Run this repository's checks (lint, type check, tests, build) for what you changed, and name the exact commands and results.
- UI work: follow the `verify-ui` skill before reporting (installed in `.claude/skills/verify-ui/` for Claude Code and `.agents/skills/verify-ui/` for Codex; same files). Render, screenshot at desktop and phone widths, run axe, test keyboard access, compare with `design/DESIGN-BRIEF.md` (never-list) and the prototype or catalog story, record a short demo video of the change, fix and retest, and end with its "UI self-check" checklist.
- Design work: follow the `design-brief` skill; read the brief in full first.
- **GemsForge UI first, then suggest** (owner request, 14 Dec 2026, platform #114): build screens with `@gemsforge/ui` components and `@gemsforge/tokens` before writing your own. Whenever you work on a screen that uses them, end the delivery report with up to 3 **UI suggestions**: a local component that should come from `@gemsforge/ui`, raw values that should be tokens, or a missing shared piece worth a GemsForge/ui story. Offer them; don't build them unasked.
- **Default size for apps** (owner decision, 1 Jan 2027, `decisions/0020`): `@gemsforge/tokens` is sized for an app by default. Your own CSS uses `--fs-*`, `--space-*` and `--target-min` instead of fixed pixels. An app's page doesn't scroll at 1280×800: long content scrolls in its own pane. A marketing or long reading page sets `data-size="large"` on `<html>`, and may scroll.
- **Easy to scan by default** (owner decision, 1 Jan 2027, `decisions/0021`): without being asked, an app screen opens with what needs the reader and one next step, shows lists as a table grouped by status (plus a Board button when work moves through stages), colors status strongly (solid labels, tinted rows, always a word, written once), shows each thing in a table or board as a picture or a word and never both (an app is its logo; a person, kind or status is a word), and explains a process as a flow map. Use the `@gemsforge/ui` parts. Skip a pick only where it doesn't fit, such as a form, and say so.
- **Colored code blocks** (owner decision, 2 Jan 2027, `decisions/0023`): without being asked, a code block in an app colors its syntax with the theme's code variables, in a fixed-width font. It stays plain only while loading or when the language is unknown, and coloring never changes its text. `capture.mjs` fails a page with a one-color code block.
- Visuals: any diagram, flowchart, timeline, chart or image you make (in a PR, issue, doc, Notion page, chat or app) follows the `visuals` skill without being asked: brand Mermaid theme, title and caption, `check-visual.mjs`, render and look at the image. Default Mermaid or chat colours are a defect. A client's deliverable uses the client's brand.
- If a check can't run, say exactly what was not verified. Never present unverified work as complete.

### Evidence: screenshots and demo video (every agent, every UI change)
Any agent (Claude Code, Codex or another) produces this evidence itself; it is the default, not on request. `SKILLS` below means `.agents/skills` or `.claude/skills`, whichever exists.
- **What runs where:** everything runs in the agent's own workspace (a cloud session, or the machine the agent runs on), never on the owner's screen, photos or files. A headless Chromium browser, driven by Playwright, opens the app running locally on synthetic data; `capture.mjs` saves screenshots and runs axe-core, and `record.mjs` records the video, which ffmpeg trims to an MP4. The pictures are of the app being built, never of a desktop.
- **When it triggers:** every story that changes something visible (a screen, component, style or theme), after it builds and its checks pass and before the report or merge request. Backend-only, docs-only and config-only changes don't trigger it. If the app can't run, say that no evidence was captured and why; never skip it silently.
- **Prerequisites:** Node 20+; `playwright` or `playwright-core` and `axe-core` resolvable from the folder you run the scripts in. Use the repository's own if it has them; otherwise don't add them to the repository (a new dependency needs the owner), but run `npm i playwright-core axe-core` in a scratch folder such as `/tmp/evidence-tools` and run the commands from there with `SKILLS` and the steps file as full paths (relative paths resolve from the folder you run in); system `ffmpeg` on `PATH`. If Playwright's own browser isn't installed, set `CHROME_PATH` to an installed Chrome (for example `/usr/bin/google-chrome`).
- **Run the app** the way the project section says, on synthetic data. Never sign in to real accounts for evidence.
- **Steps file** (`demo-steps.mjs`, kept out of Git): `export async function setup(context)` stubs every data call with synthetic data (`context.route`); `export default async function (page)` drives the change for the video (clicks, key presses, about 2 s between actions).
- **Screenshots + accessibility:** `node SKILLS/verify-ui/scripts/capture.mjs http://localhost:<port> /tmp/evidence/<issue> /<path> [/<path> ...] --steps demo-steps.mjs` writes desktop 1280×800 and phone 390×844 PNGs in light and dark, plus `report.json` (axe serious/critical findings, horizontal overflow, plain code blocks, page errors). It uses the steps file's `setup()` stubs, blocks and lists any data call nothing stubbed (as `record.mjs` does), and exits 1 if any check fails. For a state behind a click or a stub, take the screenshot in your own Playwright script with the same viewports.
- **Demo video:** `node SKILLS/verify-ui/scripts/record.mjs http://localhost:<port>/<path> /tmp/evidence/<issue>/<issue>-<what-it-shows>.mp4 --steps demo-steps.mjs [--crop "<selector>"] [--viewport 1280x800] [--scheme light|dark]`. Data calls the steps file doesn't stub are blocked and listed; stub each one and record again. One change per video, 10 to 45 seconds.
- **Check your own output before reporting:** open every screenshot, and pull frames from the video (`ffmpeg -ss <seconds> -i <video>.mp4 -frames:v 1 /tmp/evidence/<issue>/frame-<seconds>s.png`, at the start, the middle and after each action) and look at them. Confirm the change is visible, the layout is right, and nothing real is on screen (names, emails, account IDs, tokens). If you can't view images, say so in the report: unviewed evidence is unverified.
- **Where it goes:** keep evidence out of Git (`/tmp/evidence/<issue>/` or another untracked folder). Attach the files to the delivery report and link them from the PR. If your tool can't attach files, list their paths and say they weren't attached.
- **Reviewer captures too** (owner request, 14 Dec 2026, platform #114): when you review a PR that changes something visible, check out its branch, run the app and capture your own screenshots and a demo video of the change with the same commands, then attach or list them in the review. The Builder's evidence doesn't replace yours. If the app can't run where you review, say so in the review and why.
- **Report:** end with the `verify-ui` "UI self-check" lines, including `Screenshots:` and `Demo video:` (path, length, what it shows, or why there is none).

### Data, secrets and privacy (see `standards/security.md`)
- No secrets, tokens, client data or personal data in code, docs, fixtures, screenshots, logs or AI memory. Use synthetic data for tests and mocks.
- .NET data access: Dapper. EF Core only for ASP.NET Identity.
- Migrations and imports are preview-first, approval-gated and backed up, and are tested on a copy before touching real data.
- Existing code is never authorization to run a destructive operation.

### Working rules and definition of done (see `standards/definition-of-done.md`)
- **Keep what works.** Preserve existing behavior unless the story authorizes the change; name any behavior you changed in the PR.
- **Fix causes, not symptoms.** Find the root cause before you patch, and fix the defects you find before you report, or list them as open.
- **Decide routine choices yourself** within the story's scope. Ask the owner only when an ambiguity changes architecture, security, cost or what the feature is meant to do; then state the smallest safe assumption and the exact decision needed.
- **No unnecessary dependencies or frameworks.** Use what the repository already has; justify any new dependency in the PR (a new major one needs the owner).
- **Done for review** means: every acceptance criterion met or its exception documented; existing behavior preserved; changes on the issue-numbered branch with compliant commits; API and UI contracts, migrations and import boundaries consistent; this repository's checks pass with commands and results named; for UI changes, the UI inspected in a running app (`verify-ui`); accessibility, responsive behavior, privacy and security reviewed; docs changed with the behavior; and a delivery report that names anything not verified and any owner approval still needed.
- **Done** means the review passed, the lead merged into `staging` and the story closed. Implementation, verification, deployment and acceptance are separate states: report each one with evidence.

### Design contract locations
| File | Purpose |
|---|---|
| `design/DESIGN-BRIEF.md` | Purpose, audience, signature elements, do and never lists |
| `design/tokens.css` | Generated from `@gemsforge/tokens` (GemsForge/ui); never edit by hand |
| `design/wireframes.md` | Screens as ASCII layouts and Mermaid flows |
| `design/references/` | Screenshots of liked and rejected designs |
| `design/prototype.html` | Approved prototype, until catalog stories replace it |

Use semantic tokens (`--surface`, `--ink`, `--accent`, …), not raw hex colours. Product and client themes map those tokens; they never redefine the GemsForge brand layer.

### Record decisions where they live
- When the owner decides something (in chat, on a decision card, or in an issue or PR comment), write it in the same session to the file that decision governs, with the date and a link to where it was decided:
  - **Engineering-wide:** `decisions/` or `standards/` in GemsForge/platform.
  - **One product or repository:** its story, PR or that repository's docs.
  - **Brand:** the Decision log in the Google Doc **BRAND** (Drive › GemsForge Templates; agents edit it with the Google Docs connector). The old `BRAND.md` file is a superseded history copy.
  - **A business template, process or workspace:** that template, or the Notion page it lives on.
- AI memory, chat history and handoff notes may point to a decision, never be its only copy. A draft or "proposed" entry doesn't count as recorded.
- If you can't write to the home (no access, or it needs a PR the owner must approve), say so in the delivery report and name the file and the step.

### Communication
- Lead with the outcome. Separate verified facts, assumptions, recommendations and confirmed decisions.
- **Scannable writing** (owner decision, 12 Dec 2026, `decisions/0007`): every doc, PR body, issue and report follows `standards/scannability.md`. Bold label on every paragraph and bullet, 60 words at most per paragraph, no more than 2 prose paragraphs in a row, descriptive links, **Decided:** and **To do:** labels, and a Mermaid flowchart for any process of 3+ steps. Standards, SOPs, how-tos, references and explainers also give a concrete, synthetic **Example** for each rule or procedure (owner decision, 12 Dec 2026, `decisions/0008`).
- **Style for everything you write or send** (owner decision, 14 Dec 2026, platform #110): emails, Google Docs, Sheets, messages, diagrams, images, wireframes, prototypes and dashboards follow `standards/style.md`, which names the source for each: the BRAND Google Doc (authority), the GemsForge_Notes_TEMPLATE Doc (copy it for every new Doc; never a blank or unstyled export), the Notion page criteria, the email master with the signature inside the card, and the `visuals` skill. Write email with the `email` skill, documents with the `docs` skill and social post drafts with the `posts` skill. Georgia headings, Comfortaa body in Docs and Sheets, signature greens; documents add sage and gold, only with their BRAND colour meanings (green Do, sage Automatic, deep green-black Read, gold Check; owner decision, 24 Dec 2026). A client's final asset uses the client's brand.
- **Named outputs follow their schema** (owner request, 19 Dec 2026, PLAT-233): before you write an output the owner asks for by name (a recap, a status update, a story, a doc), open its entry in `standards/schemas/` (the README lists them with their trigger words), build every required part, and check its criteria before sending. A Draft entry is still followed; end that output with `Schema: <name> (Draft)`. If no entry fits and the owner asks for the same output again, offer a Draft entry.
- Delivery report: what changed, files, checks run with results, what remains, decisions and assumptions (with where each decision is recorded), and how it connects.
- **Rules used** (owner decision, 13 Dec 2026, `decisions/0010`): every delivery report and story PR body ends with one line naming the shared rules you actually used: `Rules used: block <version> · role <builder|reviewer|none> · skills <names|none> · agent <tool>` (add `· standards <names>` when you read any). Claude Code and Codex: run `node .claude/hooks/rules-used.mjs report` and paste its line (Claude Code started by Codex adds `--agent "Claude Code"`); the installed hook logs what you load (Codex through `.codex/hooks.json` since 15 Dec 2026, #138; the owner approves the repository's hooks by running `codex` in its folder or with `/hooks`, and again whenever the hook script changes, #152; if the line comes out empty, write it yourself). Another tool: write it yourself from the files you opened, with `agent <tool>`. Never list a file you didn't read. Example: `Rules used: block v0.21.0 · role builder · skills refine-story, verify-ui · agent Codex`.
- **How it connects** (required whenever an app, automation, script, workflow or integration is built, changed or explained): what triggers it, what it reads, what it writes, where the live copy runs (installed copy in a repo, scheduled task prompt, Apps Script project, deployed Worker), and whether merging the change reaches that live copy. If it doesn't, name the step that does and who takes it. Never assume a repository, document or template is read live; see the platform README, "How changes reach other repositories".

## Code Review Rules
Codex reads this section when it reviews a pull request; the Reviewer (`reviewer.agent.md`) uses it as its checklist too. Review the diff against its linked story (the `## Plan` acceptance criteria) and the rules above. Codex applies the root `AGENTS.md` rules plus those in the nearest nested `AGENTS.md`, so rules for one part of a repository go in a `## Code Review Rules` section of an `AGENTS.md` next to that code; a heading inside the project section isn't part of this section.

### Flag as P0
- Secrets, tokens, credentials, client data or personal data in code, fixtures, logs, screenshots or docs.
- A migration, import or cleanup that can destroy or corrupt real data without preview, backup and the owner's approval.
- An authentication or authorization bypass, injection, or private data exposed to the wrong user.

### Flag as P1
- A story PR that doesn't target `staging` (the default branch where a repository has no `staging`), or a PR into `master`/`main` that isn't a `chore/<KEY>-<issue>-release-<date>` release PR.
- A title not in `type(scope): KEY-issue imperative description` form, a body without `Closes #<issue>`, or no linked story.
- AI attribution in commits: AI co-author or `Claude-Session` trailers, "Generated with/by" lines, session links, or an AI name as author or committer.
- Existing behavior changed or broken without the story authorizing it, or an acceptance criterion with no test or verification step.
- Verification claimed but not shown: no commands and results, or a UI change without screenshots, accessibility check and demo video (or a stated reason there is none).
- A story PR body without a `Rules used:` line.
- UI: raw hex colours instead of semantic tokens, hand edits to generated `design/tokens.css`, a parallel component where a shared one exists, missing accessible names, labels or keyboard access.
- A new dependency without a reason, or a new major dependency without the owner's approval.
- .NET data access other than Dapper (EF Core only for ASP.NET Identity).
- A changed public contract or behavior without an accurate documentation comment, or docs left stale.
- Unrelated changes mixed into the story's PR.

### Don't flag
- Style the linter or formatter already enforces.
- A "Generated by" footer on the PR body or comments that the cloud environment added (the footer-cleanup workflow removes it); flag it only in commits.
<!-- gemsforge:agents-block:end -->

## Project section (this repository only)

Local facts for GemsForge/GemsForgeAPI. Where they differ from the shared block above, these win for local facts; the shared block wins for safety, approvals and the release flow.

### What this repository is
- The source of truth for GemsForgeAPI and the Gem Life app: the owner's personal operating system. It must work without AI.
- Stack: Swift 6 + Vapor API with Fluent and SQLite in `Sources/` (tests in `Tests/`); React + TypeScript Console in `Console/`, using `@gemsforge/ui-tamagui` (still a local workspace copy in `Console/packages/ui`); the native macOS host in `GemLifeHost/`. Data access here is Fluent, not Dapper; the shared .NET rule does not apply.
- Read first: `README.md`, `docs/Architecture.md`, `Console/ARCHITECTURE.md`, `Console/UI_STANDARDS.md`, `docs/governance/technology-and-coding-standards.md`. Prefer local React state, custom hooks and the established query/cache layer; Redux Toolkit is deferred unless cross-feature or offline workflow complexity justifies it. Don't apply Aura's C#/.NET or the portfolio's Worker conventions here.

### Commands
- API: `swift build`, `swift test --parallel`.
- Console (`cd Console`): `npm ci`, `npm run format:check`, `npm run lint`, `npm test`, `npm run build`.
- Database environments: `Scripts/validate-database-environment.sh <dev|fit|prod>`.
- Packaged app: `node Scripts/build-gem-life.mjs`, then `GEM_LIFE_PRODUCTION=1 swift run GemLife` (see `GemLifeHost/README.md`).
- Stories: `node Scripts/create-github-story.mjs` with this repository's milestone (see `docs/story-and-delivery-workflows.md`). Commit subjects and PR titles use `type(scope): GLIFE-<issue> description`, checked by `Scripts/commit-policy.mjs` (see `docs/Commit-Policy.md`; `#<issue>` passes until 2027-01-01); this repository's types are `feat`, `fix`, `refactor`, `test`, `docs`, `chore` (CI work uses `chore(ci)`).
- CI: `Console checks` and `Database validation` run on PRs and on pushes to `staging` and `master`.

### Environments
- `GEMLIFE_ENVIRONMENT` selects `dev`, `fit` or `prod`; each has its own database and backup keys (`DATABASE_PATH*`, `LIVE_DATABASE_BACKUP_DIRECTORY*`). The default is `dev`, never `prod`. See `docs/Workflow-Operations.md` and `docs/Database-Promotion-Workflow.md`.
- **Development always runs on `dev`; `prod` is only for everyday use** (owner decision, 1 Jan 2027, [project thread](https://claude.ai/code/project/chan_018MnEGNTHG9FR2ZxG9Eepgc?thread=cmsg_018MnEGNTHG9FR2ZxG9EepgcDJJbTyJ3b6qSZiASx4eoG7), #855). `swift run GemLife` without `GEM_LIFE_PRODUCTION=1` opens `dev` on port 8181 whatever `.env` says, and stops if it is asked for `fit` or `prod`. The everyday app keeps port 8180, so never point a development Console at 8180.
- Everything runs locally on the owner's Mac; there is no hosted environment yet (hosting is #581).
- **`fit` is staging** (owner decision, 12 Dec 2026, recorded in #582). Until a hosted environment exists, "checked on staging" means the `staging` build was run against the `fit` database and passed the smoke check below.

### Release and rollback
- Story branch → `staging` → `chore/<issue>-release-<date>` PR → `master`, as in the shared block and platform `standards/git-and-release.md`. The Builder merges a story PR into `staging` once the Reviewer has approved it and CI is green; a human merges every release PR into `master`.
- Smoke check (before the release PR): build `staging` with `node Scripts/build-gem-life.mjs`, start it with `GEMLIFE_ENVIRONMENT=fit` and the `fit` database and backup paths, then confirm `GET /health` answers and `/app/` loads, and open the screens the release changed. `/app/` needs the built Console: `GEM_LIFE_PRODUCTION=1 swift run GemLife` sets `GEM_LIFE_ASSETS_DIRECTORY` itself, but a bare `GemsForgeAPI serve` needs it set to the bundle's `Console` folder. A `/app/` 503 with `/health` 200 means the assets weren't found, not that the release or a migration failed.
- After a release merges into `master`, the running app is unchanged until it is rebuilt from a `master` checkout and relaunched: follow "After a release" in `GemLifeHost/README.md`.
- Database changes follow `docs/Database-Promotion-Workflow.md`: DEV → FIT → PROD, each with a verified backup first.
- Rollback: rebuild and relaunch the previous `master` commit, and restore the pre-migration backup as described in "Rollback and restore" in `docs/Database-Promotion-Workflow.md`. Migrations are not undone in place.
- Keep the API private: `docs/Deployment-Security.md` is the gate before any non-local deployment.

### Team and automation
- Implementation feedback rule: when the owner suggests or corrects code, workflow, documentation, test or policy behavior, treat it as an implementation request: make the smallest complete change, verify it, commit and push to the story branch.
- PO routing: PO-AL owns GemsForge/aura-logbook-api, PO-GF owns this repository, PO-PP owns GemsForge/professional-portfolio. A request naming one repository is handled by its PO; don't change another repository for a local request.
- `.github/agents/tamagui-codegen.agent.md` is a local role for Console UI work, alongside the shared roles.

### Managed files (don't hand-edit here)
- The shared block above, the shared roles in `.github/agents/` and `.claude/skills/` come from GemsForge/platform (run its installer to update them).
- `.github/workflows/gemsforge-policy.yml`, `commit-policy.yml`, `sync-issue-metadata.yml` and `sync-labels.yml` call GemsForge/.github `@v1`; change policy there. Per-repository settings: `ALLOWED_BASE_BRANCHES`, `PROJECT_NUMBER` and `PROJECTS_TOKEN`.
