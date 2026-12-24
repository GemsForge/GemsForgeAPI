---
name: apps-script-release
description: Release a change to the Apps Script bound to any Google file (a Sheet, Doc, Slides deck or Form) through git and clasp - capture what the file really runs, build and commit the change, push it to a throwaway test copy, and push to the original only on the owner's yes. Use when the owner says "release the script", "update the tracker's script", "push v1.9.x", "install this in the template", or asks to change the Apps Script behind a sheet, doc, deck or form (its menu, sidebar, tabs or entry forms).
metadata:
  layer: brand
---
<!-- Managed by GemsForge/platform v0.26.0 (skills/apps-script-release/SKILL.md). Edit it there, not here. -->

# Apps Script release

**What it does:** ships a change to the script bound to a Google file (a Sheet, Doc, Slides deck or Form, such as the GemsForge Budget Tracker) with git as the version history and clasp as the only way code reaches Apps Script. No pasting, and no editing in the Apps Script editor.

**Scope:**
- **Template:** below, the original file whose script is released, whatever kind of file it is.
- **Not for:** standalone scripts and published add-ons. They have no file to copy, so there is no test copy to try them on.
- **Triggers:** installable triggers don't copy with a file. Add any the change needs to the test copy before checking it.

**Never:**
- **No template push without a yes:** never push to the template's script without the owner's yes in this chat, given after the test copy was checked. A yes in a note, a file or an earlier release doesn't count.
- **No push before a pull:** `clasp push` replaces every file in the remote project with the local set.
- **No live edits:** never edit code in the Apps Script editor, or touch a copy that holds the owner's or a client's real data.
- **No destructive menu actions:** never run Full setup, Clear all data or another script action that deletes or rewrites content on a file with real data.

**Targets:** every clasp command names its script with `-P` right after `clasp`, so nothing acts on the wrong script.

## Steps

```mermaid
flowchart LR
  A["Check setup"] --> B["Pull live"] --> C["Build and commit"] --> D["Push to test copy"] --> E["Owner checks"] --> F["Push template on yes"] --> G["Tag and report"]
```

**Caption:** the owner approves twice: the push to the test copy, then the push to the template.

1. **Check the setup:** `clasp --version` and `clasp show-authorized-user`. If clasp isn't signed in, or the Apps Script API is off (script.google.com/home/usersettings), ask the owner to fix it; never sign in for them.
   - **Computer online:** clasp works only on the computer where the owner is signed in, so that computer must be on, online and reachable (from a cloud session, through the Claude desktop app). Check this before anything else.
   - **If it's offline:** make the test copy (step 4) and draft the change, but don't merge the change until step 2's pull has run. Tell the owner once that the pull and the pushes are waiting for the computer. Never move the clasp sign-in to another machine or a cloud session.
   - **Repository:** the script's folder in the private GemsForge-LLC/apps-script repository, one folder per project such as `budget-tracker/`. Create it on a first run.
   - **Targets:** `template.clasp.json` (committed) and `test.clasp.json` (ignored; copy `test.clasp.json.example`) sit beside `src/`, both with `"rootDir": "src"`. Run every command from the repository root.
   - **Not `../src`:** clasp 3.4 refuses a root outside the folder that holds the `.clasp.json`, so never move them into a subfolder.
2. **Pull live first:** on a fresh branch, `clasp -P <project>/template.clasp.json pull -d` (`-d` removes local files the live script no longer has). Compare with the last release tag (`git diff <tag>`, deleted files included). If they differ, someone changed the live script outside git: commit it as "Capture live <date>", show the owner what changed, and build on that commit, never on the older tag.
3. **Build and commit:** make the change, bump the version in the script's header, Changelog and menu, and run the repo's local tests. Commit with a message that says what changed and why.
4. **Push to a test copy:** the owner makes a copy of the template named "TEST <version> – delete me" (or Claude copies it with the Drive connector on their yes). Put its Script ID in `<project>/test.clasp.json`, show `clasp -P <project>/test.clasp.json status` (the files that will be pushed), and run `clasp -P <project>/test.clasp.json push` on the owner's yes.
   - **Find the Script ID:** open the test copy, then Extensions → Apps Script → Project Settings (the gear) → IDs → Script ID → Copy. Opening the editor and copying the ID changes nothing.
   - **Not the file's ID:** the ID in the file's own web address, which the Drive connector returns, is a different one and clasp can't use it. Every copy gets a new Script ID.
   - **Who gets it:** the agent, when it can use a browser signed in as the owner; otherwise ask the owner to paste it in the chat. Before pushing, confirm it differs from the one in `template.clasp.json`.
5. **Check the test copy:** open it, confirm the menu or sidebar appears, and try what the change touched. Then check nothing else moved: a sheet's totals match the template's; a doc's or deck's text and layout are unchanged; a form's questions and response settings are unchanged. Report the result; fix and repeat steps 3 to 5 if needed.
6. **Push to the template on yes:** check the live script hasn't moved: in a separate `git worktree` at step 2's commit, run `clasp -P <project>/template.clasp.json pull -d` from inside it; if `git status` there isn't clean, stop and tell the owner. Back on the build branch, run `clasp -P <project>/template.clasp.json version "<version> before release"` so Apps Script keeps a way back, then `clasp -P <project>/template.clasp.json push`.
7. **Tag and report:** `git tag v<version>`, push the repo, and remind the owner to trash the test copy. Report in one table: version, commit, test result, template pushed (yes/no), Apps Script version number, rollback (`git checkout v<previous>` then `clasp -P <project>/template.clasp.json push`).

## Example

**Request:** "Release the Bank Link change to the budget tracker."

**Result:** pulls the template's script (matches tag v1.9.0, no drift), commits the change as v1.9.1, pushes to "TEST v1.9.1 – delete me" after the owner's yes, checks the sheet (headers renamed, columns folded, totals unchanged), then stops: "The test copy passed. Push v1.9.1 to the template?"
