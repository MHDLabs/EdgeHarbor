# Source and Third-Party Notices

EdgeHarbor is the renamed continuation of the MHDLabs fork of byJoey/cfnew-node. The repository contains both EdgeHarbor-authored material and inherited CFnew code/data. These components do not all share one license.

## License scope

- **EdgeHarbor-authored contributions:** GNU General Public License, version 3 only (GPL-3.0-only), as stated in the repository root LICENSE.
- **Inherited CFnew source and data:** retain the original CFnew source-use and attribution license reproduced in [LICENSES/CFNEW-SOURCE-LICENSE.txt](LICENSES/CFNEW-SOURCE-LICENSE.txt). The root GPL file does not relicense those materials.
- **Third-party dependencies and assets:** retain their own licenses and notices.

Do not describe every file in this repository as GPL-3.0-only unless its copyright holder has authorized that licensing. When redistributing a combined or derivative work, preserve all applicable license texts and attribution, identify substantive changes, and verify that the intended combination and distribution comply with every applicable license. If compatibility is unclear, obtain permission from the relevant rights holder or legal advice before distribution.

## Inherited source

- Original node project: https://github.com/byJoey/cfnew-node
- Related panel/data source: https://github.com/byJoey/cfnew-panel
- Initial fork baseline: commit bda4de5cf4dade56f9a95e471c976c6a5c9b64e2.
- server.js and preferred.js in the initial baseline are inherited CFnew implementation.
- preferred-catalog.json is a snapshot of CFnew preferred endpoint data.

Renaming the repository, refactoring, language conversion, AI-assisted rewriting, or replacing parts of the implementation does not erase obligations attached to inherited material. Clearly mark substantial changes and preserve source attribution.

## Direct dependencies in the initial baseline

- ws 8.23.1 — MIT license, as recorded in the initial `package-lock.json`. Removed in Phase 1 (7 Dec 2026): the custom WebSocket proxy it served was deleted; Phase 1 uses raw Node `http` only.
- better-sqlite3 13.2.0 — MIT license, as recorded in the initial `package-lock.json`. It was declared in the initial `package.json` but was a dead dependency (no code imported it) and is a local SQLite driver, not a remote libSQL client. Removed in Phase 1 (7 Dec 2026) when the database client became `@libsql/client` 0.18.0 (see below).

## Phase 1 changes (7 Dec 2026) — attribution preserved

- The inherited `server.js` custom VLESS/TCP/UDP proxy implementation was deleted and replaced by a new Node control plane (`server.js` entry + `src/` modules). The inherited implementation remains attributed here and in LICENSES/CFNEW-SOURCE-LICENSE.txt; deletion does not erase the attribution obligation for the fork lineage.
- `preferred.js` and `preferred-catalog.json` (inherited CFnew preferred-endpoint logic and data snapshot) were deleted because remote catalog polling is prohibited by the product specification (D-16). The CFnew source attribution above still applies to the fork lineage.
- No `legacy/` directory exists in this repository, and no inherited prototype files are archived under one. (An earlier draft of this notice incorrectly claimed otherwise; corrected 7 Dec 2026.)

## Current dependencies

- `@libsql/client` 0.18.0 — MIT license (remote libSQL client, added Phase 1). Verify the exact license text in the installed package before redistribution.
- `qrcode` 1.5.4 — MIT license (QR codes as inline SVG, one per VLESS URI, added Phase 4; see docs/DECISIONS.md D-45). Pure JavaScript; its installed transitive dependencies are `dijkstrajs` 1.0.3 (MIT), `pngjs` 5.0.0 (MIT), and `yargs` 15.4.1 (MIT) with its own transitive packages. PNG generation is never used: only SVG output is requested.
- Transitive dependencies of `@libsql/client` 0.18.0 (from `package-lock.json`, verified 8 Dec 2026): `@libsql/core` 0.18.0 (MIT), `@libsql/hrana-client` 0.10.0 (MIT), `@libsql/isomorphic-ws` 0.1.5 (MIT), `libsql` 0.5.29 (MIT) with its optional platform-native packages (`@libsql/linux-x64-gnu`, `linux-x64-musl`, `linux-arm64-gnu`, `linux-arm64-musl`, `linux-arm-gnueabihf`, `linux-arm-musleabihf`, `darwin-arm64`, `darwin-x64`, `win32-x64-msvc`, all 0.5.29, MIT), `@neon-rs/load` 0.0.4 (MIT), `detect-libc` 2.0.2 (Apache-2.0), `js-base64` 3.9.8 (BSD-3-Clause), `ws` 8.23.1 (MIT, used by the hrana WebSocket client), and the `yargs`/`cliui` family (MIT/ISC). The full 51-package list with versions and licenses is recorded in docs/DEPENDENCIES.md. No dependency is GPL-licensed; no dependency license requires source disclosure for this use. `ws` 8.23.1 postdates the known ws 8.17.x denial-of-service fixes; `npm audit` could not run in the build sandbox (registry audit endpoint blocked by policy), so a fresh audit on the deployment/CI machine is still owed — see docs/DEPENDENCIES.md.

## Future dependencies and bundled artifacts

Before adding or shipping a dependency, binary, font, icon set, template, or other third-party asset:

1. Verify the exact source and license.
2. Record the dependency/version and license here or in a focused third-party notice file.
3. Keep required copyright and license text.
4. Do not bundle assets with unclear redistribution rights.

Do not copy source code, CSS, images, fonts, or branded assets from WhitePanel-UI. It is a visual reference only; see docs/REFERENCES.md.

