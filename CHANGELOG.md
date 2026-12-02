# Changelog

All notable changes to `@warpgogol/forge-system` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.3] — 2026-12-02

### Added

- **The `system` stack profile ships inside the plugin** (RFC-0026) — `forge create --profile forge-system/system` scaffolds the Warpgogol Sternsystem shape. The profile migrates out of the forge core artifact per DNA-16: stack knowledge is owned by its stack plugin.
