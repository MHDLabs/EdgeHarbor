# Dependencies and Licenses

Recorded 8 Dec 2026 from `package.json`, `package-lock.json` (lockfile v3),
and the installed `node_modules/*/package.json` license fields on Node
24.22.1. Direct dependencies are exactly two; everything else is transitive.
`npm ci` reproduces this tree (verified 8 Dec 2026, clean install).

## Direct dependencies

| Package | Version | License | Use |
|---|---|---|---|
| `@libsql/client` | 0.18.0 | MIT | Remote libSQL client (production DB + local file DBs in dev/tests) |
| `qrcode` | 1.5.4 | MIT | QR codes as inline SVG, one per VLESS URI (portal only; PNG output never requested) |

No other runtime dependency exists. Node.js built-ins cover everything else
(HTTP server, crypto, child processes, ZIP extraction). `engines` is
`24.x`; the Enzonic runtime version is still UNKNOWN (HOST-03).

## Full installed tree (51 packages, lockfile)

| Package | Version | License |
|---|---|---|
| `@libsql/client` | 0.18.0 | MIT |
| `@libsql/core` | 0.18.0 | MIT |
| `@libsql/darwin-arm64` | 0.5.29 | MIT (optional, not installed on this platform; same package family) |
| `@libsql/darwin-x64` | 0.5.29 | MIT (optional, not installed on this platform) |
| `@libsql/hrana-client` | 0.10.0 | MIT |
| `@libsql/isomorphic-ws` | 0.1.5 | MIT |
| `@libsql/linux-arm-gnueabihf` | 0.5.29 | MIT (optional, not installed on this platform) |
| `@libsql/linux-arm-musleabihf` | 0.5.29 | MIT (optional, not installed on this platform) |
| `@libsql/linux-arm64-gnu` | 0.5.29 | MIT (optional, not installed on this platform) |
| `@libsql/linux-arm64-musl` | 0.5.29 | MIT (optional, not installed on this platform) |
| `@libsql/linux-x64-gnu` | 0.5.29 | MIT |
| `@libsql/linux-x64-musl` | 0.5.29 | MIT |
| `@libsql/win32-x64-msvc` | 0.5.29 | MIT (optional, not installed on this platform) |
| `@neon-rs/load` | 0.0.4 | MIT |
| `@types/node` | 26.6.11 | MIT |
| `@types/ws` | 8.18.2 | MIT |
| `ansi-regex` | 5.0.1 | MIT |
| `ansi-styles` | 4.3.0 | MIT |
| `camelcase` | 5.3.1 | MIT |
| `cliui` | 6.0.0 | ISC |
| `color-convert` | 2.0.1 | MIT |
| `color-name` | 1.1.4 | MIT |
| `decamelize` | 1.2.0 | MIT |
| `detect-libc` | 2.0.2 | Apache-2.0 |
| `dijkstrajs` | 1.0.3 | MIT |
| `emoji-regex` | 8.0.0 | MIT |
| `find-up` | 4.1.0 | MIT |
| `get-caller-file` | 2.0.5 | ISC |
| `is-fullwidth-code-point` | 3.0.0 | MIT |
| `js-base64` | 3.9.8 | BSD-3-Clause |
| `libsql` | 0.5.29 | MIT |
| `locate-path` | 5.0.0 | MIT |
| `p-limit` | 2.3.0 | MIT |
| `p-locate` | 4.1.0 | MIT |
| `p-try` | 2.2.0 | MIT |
| `path-exists` | 4.0.0 | MIT |
| `pngjs` | 5.0.0 | MIT |
| `promise-limit` | 2.7.0 | ISC |
| `qrcode` | 1.5.4 | MIT |
| `require-directory` | 2.1.1 | MIT |
| `require-main-filename` | 2.0.0 | ISC |
| `set-blocking` | 2.0.0 | ISC |
| `string-width` | 4.2.3 | MIT |
| `strip-ansi` | 6.0.1 | MIT |
| `undici-types` | 8.9.0 | MIT |
| `which-module` | 2.0.1 | ISC |
| `wrap-ansi` | 6.2.0 | MIT |
| `ws` | 8.23.1 | MIT |
| `y18n` | 4.0.3 | ISC |
| `yargs` | 15.4.1 | MIT |
| `yargs-parser` | 18.1.3 | ISC |

License summary: MIT (majority), ISC (8 packages), Apache-2.0
(`detect-libc`), BSD-3-Clause (`js-base64`). No GPL/AGPL dependency. The
optional native packages for other platforms were not installed here; their
licenses are recorded from the `libsql` package family and must be
re-verified on a machine that installs them if redistribution of those
binaries is ever intended.

## Vulnerability review (8 Dec 2026)

- `npm audit` could NOT run in this build sandbox: the registry audit
  endpoint returned `403 policy_denied`
  (`POST https://registry.npmjs.org/-/npm/v1/security/audits/quick not
  permitted by policy`). No audit result exists from this environment, and
  none is claimed. **The owner (or CI, once the workflow file lands) must
  run `npm audit` on an unrestricted machine and record the result before
  release.** The CI workflow (`.github/workflows/ci.yml`, local only)
  currently runs `npm ci` + `npm test` + a startup smoke test; adding an
  audit step is a follow-up for the browser fallback that publishes the
  workflow file.
- Manual version notes (not a substitute for `npm audit`):
  - `ws` 8.23.1 is newer than the 8.17.x line that fixed the known
    WebSocket denial-of-service issues; the hrana WebSocket client is the
    only consumer, and only for remote libSQL connections.
  - `qrcode` 1.5.4 / `pngjs` 5.0.0: only SVG output is used; PNG decoding
    of untrusted input never happens.
  - `@libsql/client` 0.18.0 (Sep 2026) is in maintenance mode upstream
    (steering toward a Rust rewrite); it remains the selected client
    because the Phase 1 decision (D-28) stands, but a future major-version
    review is owed if upstream stops patching it. No known CVE was found
    for the pinned versions by local inspection; that sentence is not an
    audit result.
- No dependency is fetched at runtime. The Xray binary is not an npm
  dependency: it is downloaded, checksum-verified, and version-checked by
  `src/xray-binary.js` (pin v26.11.9, see docs/DECISIONS.md D-31).

## Adding a dependency

Follow NOTICE.md: verify source + license first, record version/license
here, keep required copyright text, and prefer a standard-library solution
for a few lines of code (Ponytail ladder). Never add a dependency for a
few lines.
