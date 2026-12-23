---
name: setup-repo-board
description: Give a repository its own GitHub Project board and connect it to the shared sync workflow, so new stories and PRs land on the board and move through Status by themselves. Use when the owner asks to set up, create or connect a board or Project for a repository, or when a story can't join a Project because the repository has none.
metadata:
  layer: engine
  plugin: ai-workspace-kit/setup-repo-board
---
<!-- Managed by GemsForge/platform v0.25.0 (skills/setup-repo-board/SKILL.md). Edit it there, not here. -->

# Set up a repository's board

Every GemsForge repository tracks its stories on its own Project. The shared workflow in `GemsForge/.github` (`sync-issue-metadata.yml`) adds issues and PRs to that Project and sets Status, but only when the repository has the `PROJECT_NUMBER` variable and the `PROJECTS_TOKEN` secret. Without them it skips the board and still passes. This skill turns that on in one sitting.

It uses `gh` only, so any agent CLI can follow it. The board is a GitHub Project (v2) owned by the same **user** as the token. The sync workflow looks the board up among the token owner's own Projects, so an organization-owned board won't sync: say so if the repository belongs to an organization, and stop unless the owner wants a board that only people use by hand.

## 1. Inspect first
Run these and keep the answers; change nothing yet.

```sh
repo=OWNER/REPO                       # the repository the owner named
owner=${repo%%/*}
gh auth status                        # scopes must include `project` (read:project is not enough); if not: gh auth refresh -s project (the owner approves in the browser)
gh variable get PROJECT_NUMBER --repo "$repo"          # "not found" means not wired; a number means skip to step 6
gh secret list --repo "$repo"                           # PROJECTS_TOKEN present?
gh project list --owner "$owner" --format json --jq '.projects[] | "\(.number)\t\(.title)"'
ls .github/workflows/sync-issue-metadata.yml           # in the repository's checkout: callers installed?
```

- A Project titled like the repository (exact name, or the name the owner uses for it) is the one to reuse. Never reuse another repository's Project.
- If `PROJECT_NUMBER` is set and the secret exists, the board is already wired. Verify (step 6) and report; don't create a second board.

## 2. Confirm the plan once
Creating a Project and setting an Actions secret or variable both need the owner's explicit approval (AGENTS block, Lifecycle and approvals). If the owner's request already named the repository and asked for the board, that is the approval. Otherwise show one short plan and wait:

> Set up a board for `OWNER/REPO`: reuse Project #N "Title" (or create "REPO"), link it to the repository, set `PROJECT_NUMBER=N`, and add `PROJECTS_TOKEN` from a token you copy. OK?

## 3. Find or create the Project, then link it
Create a new board by copying the GemsForge template, so the fields, views and Status options are right from the start. `gh project copy` copies fields, views and most built-in workflows, not items.

```sh
# GemsForge-LLC #4 "[TEMPLATE] GemsForge — Scrum Template": Status (six-step), Priority, Size, Story Points, Sprint, dates, and the standard views.
# Copy it into the repository owner's account: the sync workflow only sees boards owned by the token's user.
number=$(gh project copy 4 --source-owner GemsForge-LLC --target-owner "$owner" --title "${repo#*/}" --format json --jq .number)   # only when none exists
gh project link "$number" --owner "$owner" --repo "$repo"
```

After copying, set the board's auto-add workflow to this repository in the board's Settings, Workflows (a copy doesn't carry the repository filter), or name it in the report for the owner.

Linking makes the board show on the repository's Projects tab. It is safe to run again.

## 4. Check the Status options
The sync workflow moves items to these Status options by name, and fails the run if one is missing:

`Backlog`, `Ready`, `In progress`, `In review`, `Approved`, `Done`

This six-step list is the house standard for every GemsForge board (owner decision, 10 Dec 2026).

Extra options are fine (some boards also have `Ready for PR`, `QA`, `Changes requested`; the workflow never sets them). A board that lacks `Approved` fails the first time a PR gets an approving review.

```sh
gh project field-list "$number" --owner "$owner" --format json \
  --jq '.fields[] | select(.name=="Status") | [.options[].name]'
```

- **Copied board:** should already be correct; confirm and move on. If it isn't, the template has drifted: report it rather than editing the copy.
- **Existing board missing an option:** never replace its options through the API, because items would lose their Status. Give the owner the board link and the missing names to add under the board's Settings, Status. Don't set `PROJECT_NUMBER` until they're there.
- Turn off the board's built-in workflows that set Status on their own (for example "Item closed" and "Pull request merged"), or leave them only if they set the same values. Name any you left on in the report.

## 5. Token, variable and callers
The agent never sees, prints, stores or pastes the token. The owner creates a classic personal access token with the `project` and `repo` scopes (https://github.com/settings/tokens), or reuses the one other GemsForge repositories use.

- **macOS, with a checkout of `GemsForge/.github`:** the shared script verifies the token from the clipboard, sets the secret and variable, installs the callers, and reports missing Status options. Ask the owner to copy the token, then run:
  ```sh
  ~/GitRepositories/.github/scripts/bootstrap-project-board.sh "$repo" "$number" ~/GitRepositories/REPO
  ```
  Afterwards remind the owner to copy something else to the clipboard.
- **Anywhere else:** set the variable yourself, and have the owner set the secret in their own terminal so the value goes straight to GitHub. In Claude Code they can type it with a leading `!`; `gh` prompts for the value without echoing it.
  ```sh
  gh variable set PROJECT_NUMBER --body "$number" --repo "$repo"
  gh secret set PROJECTS_TOKEN --repo "$repo"          # the owner runs this one
  ```
  If `.github/workflows/sync-issue-metadata.yml` is missing, install the callers with `GemsForge/.github` `scripts/install-callers.sh <checkout>` (it copies files and doesn't commit).

Caller files the script or installer added are repository changes: commit them on a story branch and open a PR into `staging`, like any other change.

## 6. Verify
```sh
gh variable get PROJECT_NUMBER --repo "$repo"                 # prints the number
gh secret list --repo "$repo"                                 # PROJECTS_TOKEN listed (names only)
gh project view "$number" --owner "$owner" --format json --jq '{title, url}'
```

Then prove the sync end to end, once the callers are on the repository's default branch: re-run the sync for an existing open story and check that it landed on the board.

```sh
gh workflow run sync-issue-metadata.yml --repo "$repo" -f issue_number=N
gh run list --repo "$repo" --workflow sync-issue-metadata.yml --limit 1   # wait for success
gh project item-list "$number" --owner "$owner" --format json --jq '.items[] | "\(.content.number) \(.status)"'
```

If the run says `PROJECTS_TOKEN cannot access` or `could not see Project`, the token lacks a scope or belongs to a different user than the board's owner. Ask the owner for a new token; don't retry with the same one. If the repository has no open story yet, say the end-to-end check waits for the first one.

## 7. Report
Tell the owner in a few lines:
- The board: title, number and link, and whether it was reused or created.
- What is set: `PROJECT_NUMBER`, `PROJECTS_TOKEN` (present, never its value), callers installed or already there.
- Status options: all six present, or which are missing and where to add them.
- What was verified and what wasn't (for example, the end-to-end check waits for the callers PR to merge).
- Anything the owner still has to do, each with its link.

Never mark the board done in a story or change other Projects while you're here.
