---
name: workspace-doctor
description: Audit this computer's AI workspace against the 11-slot schema and report a table rated good, weak or empty by slot, changing nothing. Use when asked to check, audit or "doctor" a computer's AI setup, after setting up a new computer, after running workspace-sync, or when skills or rules seem to differ between Claude Code and Codex.
metadata:
  layer: core
---
<!-- Managed by GemsForge/platform v0.25.0 (skills/workspace-doctor/SKILL.md). Edit it there, not here. -->

# Workspace doctor

**What it does:** checks this computer against the 11 slots in GemsForge/platform `standards/ai-workspace.md` and reports a table rated **good**, **weak** or **empty** by slot. It is read-only: it suggests fixes and never makes them (#201).

**Never:** edit, move or delete a file, change a setting, or install anything during a doctor run. Report the fix instead.

## Steps

```mermaid
flowchart LR
  A["Run doctor.mjs"] --> B["Rate the judge slots"] --> C["Check plugin duplicates"] --> D["Report the table"]
```

**Caption:** the script measures; you rate what needs judgment; the owner decides the fixes.

1. **Run the script** from this skill's folder: `node <this skill's folder>/scripts/doctor.mjs`. Add `--json` for every name and count. If it says no platform checkout was found, add `--platform <path to a GemsForge/platform checkout>`.
2. **Rate the `judge` slots** (1, 4, 7, 8, 9, 10) with each slot's check, from what you can see in this session: the owner's rules files, your own tools and connectors, scheduled tasks, and where decisions are recorded. When you can't tell, rate it **weak** and say what you couldn't see.
3. **Check plugin duplicates:** the script counts plugins from every place each tool loads them (the Claude desktop app, Claude Code settings and installed plugins, Codex config) and flags skills both loose and in a plugin. If its plugin count differs from what your session lists, say so. For each duplicate, say which copy wins.
4. **Report** the script's table with your ratings filled in, then at most 3 next steps, most useful first. Each next step names the tool type that fills the slot (decision path in `standards/ai-workspace.md`).

## Rules
- **Names only:** report connector, hook and plugin names, never their settings, tokens or file contents.
- **Work computer:** the same audit applies. Don't suggest GemsForge brand, email or Notion skills there; the `work` profile leaves them out on purpose.
- **Parity (slot 3):** only GemsForge skills count toward Claude Code and Codex parity (#218).
  - **GemsForge skills:** loose skills from the platform or `~/.gemsforge/local-skills`, and skills in GemsForge's own plugins. A plugin is GemsForge's when its name or marketplace is `gemsforge` or `gemsforge-*`, its author is GemsForge, its repository is on github.com/GemsForge, or the desktop app lists it as the owner's own upload.
  - **Information only:** third-party plugin skills in Claude Code only, and loose skills with no GemsForge source in one tool only. Neither makes the slot weak.
  - **Duplicates:** a loose copy that a plugin also carries, matched by name or by its `metadata.plugin` record. The record is read from the installed copies and from the source; local-skills wins over the platform, as in workspace-sync.
  - **Next step:** `workspace-sync --write --prune` only for the copies sync's own plan would remove; other duplicates are removed by hand.
  - **GemsForge plugin skills Codex lacks (#222):** those in workspace-sync's `PLUGIN_SKILLS` say `workspace-sync --write`, or to clone gemsforge-plugin when its checkout is missing. Ones the profile leaves out are information. Any other has no repository source: moving it into platform or gemsforge-plugin, or removing the upload, is the owner's choice.
  - **Quality gaps:** different copies, a missing description or the older `~/.codex/skills` folder stay gaps for every loose skill, GemsForge's or not, since a broken copy loads in the tool either way.
  - **Fallbacks:** with no platform checkout, the doctor can't tell a skill's source, so every loose skill counts toward parity. With no sync plan (no machine profile, or the check failed), it can't tell which copies prune would remove, so it says to keep only the plugin's copy.
  - **In `--json`:** `skills.gemsforgeOnlyClaude`, `thirdPartyOnlyClaude`, `otherOneTool` and `duplicates`. `pluginOnlyClaude` still lists every Claude Code plugin skill with no Codex form; each plugin has a `gemsforge` flag.
- **Machine profile:** the script reads `~/.gemsforge/machine.json`, written by `workspace-sync --write`. No profile rates slot 11 **empty**.
- **Boundary (slot 5):** good when both tools match `standards/security.md`: Claude Code's secret-file ask rules and email guard, and Codex's `gemsforge` profile and publishing rules. The found text names what Codex can't do. A missing piece rates **weak** and is named.

## Example

**Request:** "Doctor this laptop."

**Report (shortened):**

| Slot | Rating | What was found | Next step |
|---|---|---|---|
| 3. Procedures | weak | 8 in both tools; only in Claude Code: notes-helper | Move notes-helper into local-skills and run workspace-sync |
| 5. Boundary | weak | Boundary set in part; missing: the Codex secret-files profile | Run workspace-sync --write |
| 6. Guardrails | empty | No user-level hooks | Run workspace-sync --write to install the guard hook in both tools |
| 11. Sync and live copy | good | Profile personal: every skill current, no drift | - |

**Next steps:** run workspace-sync --write for the guard hook and the boundary (Hooks, slots 5 and 6), then move notes-helper (Skills, slot 3).
