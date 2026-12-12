# GemsForge AI Scrum Team (superseded)

This document described the earlier seven-responsibility GemsForge AI Scrum Team and its approval steps. It was replaced on 12 Dec 2026 by the shared GemsForge rules in this repository's `AGENTS.md` (managed block v0.7.0 or later):

- Three roles: the Builder (`.github/agents/builder.agent.md`), the Reviewer, also called QA (`.github/agents/reviewer.agent.md`), and the Owner. See GemsForge/platform `decisions/0004-three-roles.md`.
- A story with a Plan is `Ready` and starts without waiting for the owner. The Builder merges a Reviewer-approved story PR with green CI into `staging` without owner sign-off. See GemsForge/platform `decisions/0003-no-owner-signoff-before-staging.md`.
- Release PRs into `master`, deploys, secrets, credentials, production data, destructive operations and shared-policy changes still need the owner.

The Scrum Master is the shared automation defined in GemsForge/platform `agents/automations/scrum-master.md`. The checkpoint and delivery-report templates stay in `docs/governance/templates/`.
