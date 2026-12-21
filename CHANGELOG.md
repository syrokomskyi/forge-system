# Changelog

All notable changes to `@warpgogol/forge-system` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
## [2.0.10] — Unreleased

### Fixed

- Admit the forge 12 core: the manifest `forgeRange` is now `>=11.0.0` and the peer dependency is `^11.0.0 || ^12.0.0`, so the plugin loads under forge 12 instead of refusing at load time. The packed-artifact invariant now asserts that both ranges admit the running core and the previous release line, replacing the lockstep-equality check that guaranteed every core major bump broke the plugin it was meant to protect.

## [2.0.9] — 2026-12-12

### Fixed

- Ready tasks can be cancelled with a reason. Closing a ready task as externally completed additionally requires `--completed-elsewhere` with an RFC/ADR, commit SHA or task reference; the evidence is retained in history.
- External completion writes `forge/system-task@2`; legacy @1 records remain readable. Consumers must upgrade before reading newly emitted @2 records. Historical dispatch evidence remains attached to its original attempt.
- Version-set temporary worktree cleanup preserves unknown ignored data and reports retained paths. Friction scans accept the supported @1/@2 task record formats.

## [2.0.8] — 2026-12-11

### Fixed

- Business control-plane product resolution accepts the full `forge/business@1` manifest surface, including `exportsDir`, `documents`, `validation`, and `decisionsDir`. A valid manifest no longer refuses `system.task.dispatch` or `system.task.collect` with `SYSTEM-TASK-05`; the local schema copy now mirrors the runtime contract for the whole forge major.

## [2.0.7] — 2026-12-11

### Fixed

- `system.task.dispatch` inside business territory now routes product session creation through the central `flow.open --product` discipline rather than direct legacy in-process mutation. Uncertain business-territory discovery fails closed, and older core runtimes missing the paired discovery surface produce a typed dispatch refusal instead of breaking plugin load.
- Compass contract/history hygiene was completed across governed plugin modules; no additional runtime behavior change.

## [2.0.6] — 2026-12-09

### Fixed

- `system.friction.scan` now resolves committed evidence branches by repository topology: session-mode products continue to use `develop`, while a direct business control plane reads its hub queue evidence from `main` when no `develop` branch exists. This removes the false unreadable-queue errors in direct business roots.

## [2.0.5] — 2026-12-09

### Fixed

- `system.products.status` now resolves member checkouts through the business roster and scopes registry-vs-disk discovery to the control-plane `products/` tree instead of scanning unrelated siblings of the business root.
- `system.friction.scan` now batches committed per-record friction reads through one verifier-git consult per product instead of re-judging the whole repository for every record, keeping federation scans bounded on large friction registries.

## [2.0.4] — 2026-12-09

### Fixed

- `system.outbox.scan`, `system.friction.scan`, and `system.versionset.record` now resolve managed-product checkouts through the business roster before the legacy `products.local.yaml` fallback, so federation evidence collection works in the business control-plane `products/<id>` topology.
- `system.task.status` no longer re-probes product checkouts for terminal integrated, verified, or done tasks; terminal queue state already proves the integration transition, and retired or protected members may be deliberately unavailable.

## [2.0.3] — 2026-12-09

### Fixed

- Completed roster-aware system task lifecycle resolution: `system.task.status` and `system.task.collect` now use the same business-roster-first checkout resolution as dispatch, while `--mark-failed` remains reachable without a product checkout.
- Dispatch brief leak screening now covers sibling paths known only through the business roster, including roster products absent from the federation product map.
- Business control planes keep an explicit legacy `products.local.yaml` fallback for system-only products that are deliberately outside the managed-product roster.

## [2.0.2] — 2026-12-09

### Fixed

- `system.task.dispatch` now resolves managed-product checkouts through the business control plane's `forge/business-roster@1` roster before falling back to legacy `system/products.local.yaml` folders. The roster is authoritative in business mode, inactive or escaping product targets fail closed as SYSTEM-TASK-05, and legacy standalone system hubs keep their existing behavior.

## [2.0.1] — 2026-12-08

### Fixed

- Repaired extraction-relative runtime imports in the compiled `system.*` command surface so the packed npm artifact loads as a Forge plugin in a clean consumer install.
- Aligned `peerDependencies` and `forge.plugin.yaml` compatibility with `@warpgogol/forge` v11; the plugin uses internal core modules that are not part of the v10 artifact.
- Added packed-tarball consumer smoke coverage instead of relying on monorepo typecheck alone.

## [2.0.0] — 2026-12-08

### Added (RFC-0043)

- Physical implementation of the system-federation plugin: `system.*` handlers, schemas, task store, outbox, and validators relocated from the forge core into this package and executed through the forge plugin loader.


## [1.2.2] — 2026-12-07

### Fixed

- Actually ship the manifest-version synchronization promised by 1.2.1: `forge.plugin.yaml` now moves to 1.2.2 with `package.json`. The 1.2.1 artifact was cut through the stale `forge-stable` 10.13.3 binary, which predates the sync implementation, so it still carried manifest version 1.2.0.

## [1.2.1] — 2026-12-06

### Fixed

- `forge.plugin.yaml` now truthfully reports the artifact version being published; previous manifests lagged the package release line.

## [1.2.0] — 2026-12-03

### Fixed

- package.json `repository.url` now names the standalone repository — the 1.1.0 CI publish was correctly refused by npm sigstore provenance validation (E422: declared forge.git, attested forge-astro/forge-system.git). No content change; 1.1.0 never reached npm.

## [1.1.0] — 2026-12-03

### Added

- First extraction-pipeline release — the package now publishes through the same repo-extract + CI provenance-carried path as forge and forge-typescript (extract.config.yaml, standalone GitHub repository, npm provenance attestation). No content change over 1.0.3; this release replaces the manual provenance-less publication line.

## [1.0.3] — 2026-12-02

### Added

- **The `system` stack profile ships inside the plugin** (RFC-0026) — `forge create --profile forge-system/system` scaffolds the Warpgogol Sternsystem shape. The profile migrates out of the forge core artifact per DNA-16: stack knowledge is owned by its stack plugin.
