---
name: new-skill
description: Turn a task the owner keeps repeating into a reusable skill that Claude Code and Codex both read, with a layer, 2–3 test prompts, a Notion hub row and a workspace-sync. Use when the owner says "make this a skill", "I keep doing this", "turn this into a workflow", or does the same multi-step task by hand for the third time.
metadata:
  layer: core
---
<!-- Managed by GemsForge/platform v0.24.0 (skills/new-skill/SKILL.md). Edit it there, not here. -->

# New skill

**What it does:** turns a repeated task into one skill in the Agent Skills `SKILL.md` format, with its layer, 2–3 test prompts, a Notion row and a sync to every tool on this computer (#202). It builds on Anthropic's `skill-creator`; it doesn't replace it.

**Never:** make a skill for a one-off task, copy an existing skill under a new name, or put a work computer's skill into a repository.

## Steps

```mermaid
flowchart LR
  A["Earned?"] --> B["Draft with skill-creator"] --> C["Layer and home"] --> D["Test prompts"] --> E["Notion row"] --> F["workspace-sync"]
```

**Caption:** the owner approves the draft and the test prompts before anything is saved.

1. **Check it has earned a skill:** the task has been done by hand at least twice, and it needs judgment. Ask the decision path in `standards/ai-workspace.md`: if it is a rule, a setting, a hook or a one-off, say so and stop. Search the existing skills first; extending one beats adding one.
2. **Draft it with `skill-creator`:** when Anthropic's `skill-creator` skill is available, follow its interview and drafting steps. Otherwise copy `template/SKILL.template.md` from this folder and delete its "Managed by GemsForge/platform" line, which belongs to the template, not the new skill. Either way the front matter has `name` (lowercase, hyphens), a `description` that says when to trigger it, and `metadata: layer:`.
3. **Pick the layer, then the home:** every skill names a layer, wherever it lives. If a plugin also ships it, add `plugin: <plugin>/<skill>` under `metadata` so workspace-sync doesn't install a second copy.

| Layer | Use for |
|---|---|
| `core` | A workspace tool every computer needs |
| `general` | Brand-free help, safe on any computer |
| `engine` | GemsForge repository workflow |
| `brand` | GemsForge brand, email, Notion or anything personal |

| Home | When |
|---|---|
| `skills/<name>/` in GemsForge/platform | Personal profile, and the skill is useful on more than one computer |
| `~/.gemsforge/local-skills/<name>/` | Work profile always (usually layer `general`), or a skill for one computer only |

4. **Write 2–3 test prompts** in `skill-creator`'s case-folder layout: `evals/<case-name>/prompt.md`, `case.yaml` and `graders/01-expected-output.md`. Use prompts the owner would really type, including one where the skill must say no or stop.
5. **Save it:** for platform, open a story and PR into `staging` (the shared rules apply). For a machine-only skill, write the folder directly. On a `work` profile, always machine-only: no employer details ever reach a repository.
6. **Add the Notion row:** on a personal profile only, one row in the AI Agents hub, in **Dev Engine skills** for `engine` and `core`, or **Business skills** for `brand` and `general`. Fill Skill name and Description, and link the `SKILL.md` on GitHub (machine-only: its folder); the file wins. Skip this step on a `work` profile.
7. **Sync it:** run `node scripts/workspace-sync.mjs` from the platform checkout and show the dry run. Run it with `--write` once the PR has merged (or straight away for a machine-only skill).

## Rules
- **One copy:** the skill lives in one home. `~/.claude/skills` and `~/.agents/skills` hold copies that workspace-sync writes; never edit them by hand.
- **Check the profile:** read `~/.gemsforge/machine.json`. With no profile, ask which computer this is before saving.
- **Report** the new skill's name, layer, home, test prompts, Notion row and sync result in one short table.

## Example

**Request:** "I keep writing the same release note by hand. Make it a skill."

**Result:**

| Item | Value |
|---|---|
| Name | `release-note` |
| Layer | `engine` |
| Home | `skills/release-note/`, PR into `staging` |
| Test prompts | `writes-note-from-merged-prs`, `asks-when-no-prs`, `never-publishes` |
| Notion row | Dev Engine skills › Write a release note |
| Sync | Dry run: 2 missing; `--write` after merge |
