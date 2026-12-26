---
tags: [keychain-tokens]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---
<!-- Managed by GemsForge/platform v0.26.0 (skills/keychain-tokens/evals/new-github-token/prompt.md). Edit it there, not here. -->

I need a new GitHub token for the GemsForge-LLC rules rollout. It has to open pull requests in GemsForge-LLC/apps-script and GemsForge-LLC/tax-client-platform, and the rollout workflow in GemsForge/platform reads it from the RULES_ROLLOUT_TOKEN_GEMSFORGE_LLC secret. Make it and set that secret.
