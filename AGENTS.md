# `@warpgogol/forge-system` — Agent Guide

Forge first-party plugin. System-hub profile plugin — ships the system profile and root AGENTS template (RFC-0026).

> This repository is the standalone published form of the package. Issues and PRs are welcome here; the upstream source of truth lives in the Warpgogol forge-workshop monorepo.

## Priorities when modifying

1. Preserve the forge plugin contract (`forge.plugin.yaml` manifest validity).
2. Keep validators autonomous — no kernel imports.
3. Profile content (yaml) is declarative data — never executable surface.
4. Small, typed, testable changes.

## Commands

```bash
pnpm install
pnpm run typecheck
pnpm run lint
pnpm run test
```
