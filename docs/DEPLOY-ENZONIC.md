# Deploying EdgeHarbor on Enzonic Deploy — Owner-Led Checklist

Status: NOT performed. No deployment, login, or live test on Enzonic has
occurred. This document is the exact checklist the project owner follows
in the Deploy console. Nothing here was executed by an agent. If any step
fails or contradicts what the console shows, stop, record the exact
console/build output, and do not improvise a workaround — especially
never a keep-alive, synthetic-traffic, or policy-evasion mechanism.

Read first: docs/REFERENCES.md (Enzonic research), docs/ACCEPTANCE.md
(HOST-01..15 + E2E-01..12), docs/SECURITY.md, and docs/DECISIONS.md §3
(host gates R-01..R-09, all UNKNOWN until this checklist is run).

## 0. Before you start — gates this deployment must answer

This deployment is a verification exercise, not just an install. Record
the answer to each gate with the exact evidence (build log line, console
screenshot text, endpoint output). A gate is proven only by that evidence.

1. Node runtime version actually used by Server Mode (HOST-03).
2. Listener-port variable + bind address the platform assigns (HOST-04).
3. Whether Xray execution + Node `child_process` supervision work (HOST-07).
4. Whether outbound destination TCP and UDP DNS work (HOST-09/10).
5. Whether WSS upgrade + bidirectional traffic survive the ingress (HOST-06).
6. Whether XHTTP streaming/cancellation/backpressure/ALPN survive (HOST-11).
7. Whether the managed libSQL database works from Deploy, survives
   restart/redeploy, and how its idle scale-to-zero behaves (HOST-12/14).
8. Whether the 512 MB allowance holds for Node + Xray under load (HOST-08).
9. Whether the proxy/VPN allowance in Enzonic's terms applies specifically
   to Deploy Free/Hobby for this authenticated personal use (HOST-13).
   The general terms text naming Xray does NOT by itself prove Deploy
   scope, and free-server scanning/suspension language exists. If the
   answer is unclear, ask Enzonic support in writing before carrying
   real traffic. Do not disguise the software.

## 1. Prepare the managed database (Enzonic Databases)

Enzonic Databases is a separate product from Deploy. In the Databases
console:

1. Create a database with the **libSQL** engine (SQLite over HTTPS).
2. Note the connection URL (hostname like `*.db.enzonic.com`) and whether
   an auth token is issued for it. Keep both out of chat, screenshots
   shared publicly, and git.
3. Decide the expected URL scheme for `DATABASE_URL`: the app accepts
   `libsql://` or `https://` in production (both are tried by
   `@libsql/client`). If the console gives a different scheme, stop and
   record it — do not reformat it by guessing.
4. Do NOT use a local SQLite file as production storage: the Deploy
   filesystem has no documented persistence contract.

## 2. Prepare environment variables (Deploy console, per-environment)

Set these in the Deploy project's environment settings (production
environment). Values are secrets: paste them in the console only, never
in git, issues, or chat. Generate fresh values; do not reuse values from
any other system.

| Name | Required? | Format / validation (enforced at startup) | Default / behavior |
|---|---|---|---|
| `NODE_ENV` | No (defaults to `production`) | `production` or `development` only; anything else fails startup | `production` when unset/empty. Development mode disables the Secure cookie flag and HSTS and logs a warning — never use it in production. |
| `PORT` | Platform-assigned | Integer 1–65535. If present but invalid, startup fails (no silent fallback). | If unset, `SERVER_PORT`, then 3000. **Verify which variable Enzonic actually sets** (gate 2); record it. |
| `SERVER_PORT` | Only if `PORT` is unset | Integer 1–65535 | Fallback port source. |
| `HOST` | No | No whitespace; must be a bind address | `0.0.0.0`. If the platform requires a specific bind, set it and record it. |
| `PUBLIC_BASE_URL` | **Yes in production** | Origin only: `https://` + host, no path/query/userinfo. `http:` is rejected in production. | In development only, defaults to loopback with a warning. This is the canonical public origin for every subscription URL; never derive it from request headers. |
| `DATABASE_URL` | **Yes** | Production: must start `libsql://` or `https://`. Development/tests: also `http://` loopback-only or `file:` allowed. | No default. Startup fails without it. |
| `LIBSQL_AUTH_TOKEN` | Only if the managed DB issues one | Opaque token string, passed through as-is | Unset when the DB needs no token. Never log it. |
| `APP_ENCRYPTION_KEY` | **Yes** | Exactly 32 bytes: 64 hex chars, or 43–44-char base64. Anything else fails startup; no key is ever generated silently. | No default. Changing it after data exists makes encrypted UUIDs and backups undecryptable — key rotation needs a documented decrypt/re-encrypt migration (none exists yet). |
| `SETUP_TOKEN` | Only until the first admin exists | At least 16 characters | Unset after setup. The `/setup` route returns 404 once an admin exists, but **remove the variable from the environment after setup anyway** and redeploy: the app does not invalidate the env var itself. |
| `RECOVERY_TOKEN` | Only during a recovery | At least 16 characters | Unset normally. Set it + redeploy to use `/setup-recovery`, then remove it + redeploy again. A successful recovery revokes all sessions. |
| `XRAY_ENABLED` | No | `true`/`false` only | `true`. `false` disables binary acquisition entirely; the control plane still starts and the data plane reports unavailable. |
| `XRAY_BIN_PATH` | No | Absolute path to an owner-provisioned Xray binary | Unset: the app downloads the pinned release (see §3). If set, the binary is version-checked (`xray version` must report the pinned version) and rejected otherwise. |
| `XRAY_BIN_DIR` | No | Absolute path | OS temp dir `edgeharbor-xray` by default. Never assume the repo dir is writable or persistent. |
| `XRAY_TRANSPORTS` | No | Comma list of `ws` and/or `xhttp` only, no repeats | `ws,xhttp`. sing-box clients get WS-only output regardless; see docs/COMPATIBILITY.md. |
| `STATS_POLL_INTERVAL_MS` | No | Integer 1000–300000 | `10000` (10 s sampling; quota overshoot between polls is expected and disclosed in the UI). |

Startup fails fast (exit 1, no listener) on any invalid variable, naming
only the variable — never its value.

## 3. Xray binary acquisition expectations + gates

By default (`XRAY_BIN_PATH` unset, `XRAY_ENABLED=true`), the app on first
start downloads `Xray-linux-64.zip` v26.11.9 + its `.dgst` from the
official GitHub release tag over HTTPS, verifies the SHA-256 byte-for-byte
against the `.dgst`, cross-checks it against the pinned hash in
`src/xray-binary.js`, extracts only the `xray` executable, and installs it
with `0700` permissions. Any failure leaves no partial executable and the
control plane starts with the data plane honestly unavailable.

Before relying on this, verify on the real deployment:

- The runtime architecture is `x64` (only `Xray-linux-64.zip` is pinned;
  the arm64 asset name was never verified and is never guessed).
- The deployment allows outbound HTTPS to `github.com` (releases) at
  startup, file creation with `0700`/`0600` permissions in the temp dir,
  and executing the downloaded binary.
- The pinned tag is still the latest stable release: re-check
  <https://github.com/XTLS/Xray-core/releases/tag/v26.11.9> and the
  `.dgst` at deploy time. If the tag was withdrawn/superseded, stop —
  the pin (version/asset/hash constants) must be re-verified and updated
  in code, with tests, before deploying. Never use `latest`.
- If downloads are blocked, provision the binary yourself via
  `XRAY_BIN_PATH` after verifying its version and checksum out of band,
  and record how you did it.

## 4. Deploy steps (Deploy console)

1. Connect the GitHub repository `MHDLabs/EdgeHarbor` (`main`) in
   <https://deploy.enzonic.com/new>. Confirm the project is created as a
   **Deploy** project on the **Free/Hobby** plan in **Server Mode** — not
   Node.js Hosting, game hosting, or a VPS (HOST-01/02).
2. Set the environment variables from §2 (production environment).
3. Confirm the build/start commands the console detects. Record the exact
   Node version the build log reports, the detected framework/start
   command, and how Server Mode was triggered. If the console offers a
   config file or start-command override, record what you set — do not
   assume `npm start` (`node server.js`) is what ran.
4. Deploy. Watch the build log end-to-end and save it.
5. If the build fails, record the exact error. Do not add build-time
   workarounds (compilers, native rebuilds, vendored binaries) without
   recording them as deployment findings — the app has no native npm
   dependencies by design, and the only native artifact is the Xray
   binary handled in §3.

## 5. Post-deployment checks the owner must run

Run in order; record the result of each. Stop at the first failure and
record the exact output.

1. **Health/readiness.** `GET /healthz` → `200 ok`.
   `GET /readyz` → `200 {"status":"ready"}`. A 503 means the DB or
   migrations failed — check runtime logs (log retention is 1 day on
   Free; save them).
2. **First admin setup.** Open `/setup` in a browser. It must render
   only while no admin exists. Create the admin with `SETUP_TOKEN` + a
   ≥12-character password. Confirm `/setup` then returns 404. Remove
   `SETUP_TOKEN` from the environment and redeploy.
3. **Login + session.** Log in at `/login`. Confirm the session cookie
   is `__Host-` prefixed, Secure, HttpOnly, SameSite=Strict (browser dev
   tools). Log out; confirm the session no longer works.
4. **Subscriber + subscription.** Create one subscriber in the admin UI,
   save the one-time token shown, and confirm the token is never shown
   again. Fetch `/sub/<token>` (Base64), `/sub/<token>/clash`,
   `/sub/<token>/singbox`, and `/portal/<token>`; confirm `Cache-Control:
   no-store` and that an inactive/unknown token gets 403/404 with no
   profile. Confirm the portal shows usage/expiry/state and QR codes.
5. **Data-plane status.** In `/admin/status`, confirm Xray reports
   `running` with the pinned version, or record honestly that it reports
   unavailable + the reason. If unavailable, the §3 gates failed — do
   not proceed to client tests.
6. **Real client tests (one pair at a time, exact versions recorded).**
   Import the generated profile into: (a) a Mihomo/Clash.Meta client
   (WS, then XHTTP if the client core is ≥1.19.22 — verify the bundled
   core version, not the GUI version); (b) an official sing-box client
   (WS only — XHTTP is unsupported upstream and must never appear in its
   output); (c) an Xray-core client (v2rayN/v2rayNG or equivalent, WS
   and XHTTP `packet-up`). For each: import succeeds, bidirectional
   traffic flows through the public HTTPS ingress to a real destination,
   and the admin dashboard usage counters increase for that subscriber.
   Record client/core versions, transport, and result in
   docs/ACCEPTANCE.md (E2E-11, COMPATIBILITY.md rows stay Unknown until
   this is done).
7. **Quota/expiry enforcement.** Disable the test subscriber and confirm
   new connections stop; re-enable and confirm access returns only when
   expiry/quota allow. Set a tiny quota, pass traffic, and confirm the
   state flips to quota-exceeded after the next poll (≤10 s + poll
   time) and new connections stop. Note: existing sessions are not
   killed instantly and traffic between polls can overshoot — that is
   the documented caveat, not a bug.
8. **Persistence across redeploy.** Note a subscriber's usage, redeploy
   (and roll back once, if the console supports it), and confirm the
   subscriber, usage, endpoints, and admin login all survive (HOST-12/14).
   Repeat after the database has been idle >5 minutes (managed-DB
   scale-to-zero) and record wake latency.
9. **Sleep/wake observation (deferred issue — observe only).** Leave the
   deployment idle >15 minutes, then request `/healthz` and record wake
   latency and whether in-flight/long-lived connections survive. Do NOT
   add keep-alive traffic to avoid the sleep.
10. **Backup/restore on the real database.** Export an encrypted backup
    from `/admin/backup`, create a second subscriber, restore the backup,
    and confirm the second subscriber is gone, the first remains, and
    the admin password still works (E2E-12). Keep the backup file as
    secret as the database.
11. **Memory observation.** While carrying the client traffic from step 6,
    record the memory the console reports for the instance and compare
    with the 512 MB allowance (HOST-08). Local-only measurements from
    8 Dec 2026 (Node ~81 MiB idle, ~82 MiB + Xray ~32 MiB with one active
    subscriber, no traffic load, local file DB, development mode) are
    NOT Enzonic evidence: on Deploy the remote DB, production mode,
    real traffic, and transient scrypt hashing (up to ~128 MiB per
    concurrent verification, max 2 concurrent) all change the picture.
    Treat headroom as unproven until measured here.
12. **Policy check (HOST-13).** Re-read the current Enzonic terms as they
    apply to Deploy and, if applicability is unclear, get written
    clarification from Enzonic support before real traffic. Record the
    answer and date.

## 6. Recovery (no SSH / no local CLI on Deploy)

- **Forgotten admin password:** set `RECOVERY_TOKEN` in the Deploy
  environment, redeploy, use `/setup-recovery` (token + new password),
  confirm all sessions were revoked, then remove `RECOVERY_TOKEN` and
  redeploy. There is no CLI/script recovery path.
- **Bad config / bad deploy:** use Deploy rollback to the previous
  deployment; authoritative data lives in the managed DB, not the
  deployment filesystem, so rollback must not erase it — verify with
  step 5.8.
- **Lost/corrupt database:** restore from an encrypted backup export
  (step 5.10) into the managed DB via `/admin/backup/restore` after
  validating the backup; admin credentials are never in the backup and
  must be recreated via setup/recovery if the admin row is gone.
- **Key loss:** if `APP_ENCRYPTION_KEY` is lost, encrypted UUIDs and
  backups cannot be recovered. There is no recovery path; re-creation of
  subscribers is the only option. Guard the key accordingly.

## 7. Known limitations at deploy time

- Cloudflare Worker connector: DEFERRED, not in v1.
- sing-box + XHTTP: unsupported upstream; never emitted.
- Mihomo XHTTP: requires core ≥1.19.22; older cores silently fall back
  to TCP — verify the bundled core version.
- 15-minute Free sleep + 5-minute managed-DB idle sleep: deferred by the
  owner; observe, do not evade.
- Quota is sampled (10 s) and does not kill existing sessions instantly.
- No multi-instance/HA claim on the Free target; one instance only.
- Audit history has no pruning policy; backups grow with it.
- Rate limits key on the peer socket address, which may be the ingress
  address on Deploy (see docs/SECURITY-REVIEW.md R-1).
- D-39 (tunnel disconnect timing after disable/rotation) and DNS
  through the tunnel remain unverified.
