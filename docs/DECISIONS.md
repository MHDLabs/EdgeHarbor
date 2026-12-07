# Decision Register and Implementation Risks

Status: Enzonic-first product direction approved; host compatibility evidence is still incomplete. Last reviewed 2026-12-07.

This register distinguishes product decisions from provider capabilities. An Enzonic feature is not considered supported just because it exists on a VPS, in another Enzonic product, or in a local development environment.

## 1. Product and platform decisions

| ID | Decision | Status | Notes |
|---|---|---|---|
| D-01 | Primary target is Enzonic Deploy Free (Hobby), Server Mode | Locked | This is the required first deployment target, not a generic VPS. |
| D-02 | Product is an advanced evolution of the MHDLabs CFnew fork | Locked | Preserve useful inherited behavior; removals require an explicit product reason. |
| D-03 | One Deploy project, one Server Mode instance, one Node application listener | Locked | No cluster, extra public listeners, or VPS process manager. |
| D-04 | One local administrator, multiple subscribers | Locked | No roles, teams, signup, or multi-tenancy. |
| D-05 | Node.js application/control plane; official Xray-core planned as sole proxy data plane | Selected, host-gated | Xray executable and child-process execution must be proven on Enzonic before implementation. |
| D-06 | VLESS only | Locked | Avoid protocol sprawl. |
| D-07 | WebSocket first; XHTTP desired | Partly validated | WebSocket server mode is documented. XHTTP streaming/ALPN through ingress is not. |
| D-08 | DNS UDP on port 53 only | Desired, host-gated | Outbound UDP is not documented; no other UDP is in scope. |
| D-09 | TLS required at trusted public ingress | Locked | Enzonic provides HTTPS for deployed apps; app does not bind public 443 itself. |
| D-10 | Durable remote database | Locked requirement; engine open | Do not assume Deploy local storage persists across deployment. Evaluate Enzonic libSQL or PostgreSQL. |
| D-11 | Vanilla HTML/CSS/JavaScript served by Node; same-origin JSON API | Locked | No frontend framework, bundler, or remote UI dependency in v1. |
| D-12 | Separate subscriber UUID and subscription token | Locked | Connection credential and portal credential are different secrets. |
| D-13 | Token-protected read-only subscriber portal | Locked | No subscriber account management surface. |
| D-14 | Sampled traffic accounting every 10 seconds | Conditional | Requires Xray stats API and stable database updates on the selected host. |
| D-15 | Lifetime usage; manual reset only | Locked | No recurring quota scheduler. |
| D-16 | Manual endpoint management | Locked | No scanner, discovery, or external catalog crawler. |
| D-17 | Optional fixed Cloudflare Worker forwarder in later phase | Optional | Worker is not a proxy core or control plane and must not evade host policy. |
| D-18 | No payments, Telegram automation, multi-server, extra protocols, or unverified device limits | Locked non-goals | Protects first-release scope. |
| D-19 | Persian (fa-IR), RTL interface for v1 | Locked | Matches the initial operator and subscriber experience. |
| D-20 | Node runtime version | Open — gate R-06 still open | Confirm exact Node version used by Enzonic Deploy; do not assume Node 24 or 26. Phase 1 code was tested locally only on Node 24.22.1; `engines` is pinned to `24.x` as the tested major (see D-28). If Enzonic runs another major, the pin must be re-tested and changed before release. |
| D-21 | Initial planning load of 50 subscribers and 10 concurrent sessions | Sizing assumption only | Must be benchmarked within 512 MB; not a hard limit or capacity claim. |
| D-22 | Admin password change revokes all sessions; emergency recovery via Enzonic env-var token + redeploy (no local CLI) | Locked (adapted 7 Dec 2026) | INTERFACE-SPEC §2.2 was corrected accordingly. Recovery: owner sets a new `RECOVERY_TOKEN` in Enzonic env vars, redeploys/restarts, uses `POST /setup-recovery` to set a new password (all sessions revoked in the same transaction), then removes the token and redeploys. No SSH/local-CLI assumption. |
| D-23 | Encrypted backup/restore of durable records from the selected remote DB | Locked goal; format defined in Phase 5 | INTERFACE-SPEC §2.10 was re-specified: no "encrypted SQLite backup" claim. Backup is an encrypted export of durable records from the remote database; restore validates before changing active data. |
| D-24 | Enzonic Free idle sleep after 15 minutes | Explicitly deferred | Do not add keep-alive tricks or synthetic traffic. Revisit later. |
| D-25 | Database engine/client: remote libSQL via `@libsql/client` 0.18.0 | Locked (Phase 1, 7 Dec 2026) | Evidence in §7. Production `DATABASE_URL` must be `libsql://` or `https://`; `file:` URLs are local-development only. `pg` was rejected for Phase 1: no local PostgreSQL server was available to test transactions/CI, and it needs a provisioned server for every test run. Revisit only with a provisioned PostgreSQL and passing transactional tests. |
| D-26 | Remote catalog polling, dummy node, and custom Node proxy relay removed | Locked (Phase 1, 7 Dec 2026) | `preferred.js` + `preferred-catalog.json` deleted; inherited `server.js` relay/parseHeader/UDP code deleted. No subscription endpoint serves credentials until Phase 4. See C-01/C-06/C-07 in §7. |
| D-27 | Listener port: try `PORT`, then `SERVER_PORT`, then 3000; log which source was used | Locked (Phase 1, 7 Dec 2026) | The Deploy port variable is UNKNOWN (research 7 Dec 2026). Trying both is a compatibility shim, not evidence. Never bind 443. If neither variable is set locally, 3000 is a local default only. |
| D-28 | Node `engines` pinned to the tested major (`24.x`) | Locked for Phase 1 | Tested locally on Node 24.22.1 only. This pin is code reality, not an Enzonic claim: Enzonic's runtime version is still UNKNOWN (R-06). Do not widen the range without testing on that major and confirming the Enzonic runtime. |
| D-29 | Cloudflare Worker connector DEFERRED | Deferred 7 Dec 2026 | Removed from the active v1 roadmap (ROADMAP Phase 6). Optional future scope only; not approved v1 work. The ARCHITECTURE Worker boundary note is retained as deferred-only. |
| D-30 | Mission supersession of the AGENTS.md code-writing prohibition | Mission-only, 7 Dec 2026 | Mahdi authorized this EdgeHarbor mission on MHDLabs/EdgeHarbor main (Persian confirmation 21:04 Tehran 7 Dec 2026, naming the EdgeHarbor workspace and the execution-risk warning), and the coordinator confirmed it supersedes the AGENTS.md prohibition FOR THIS MISSION ONLY. The prohibition text in AGENTS.md was not removed; a dated note records the supersession. The supersession does not authorize deploying to Enzonic, live Enzonic tests, Cloudflare work, synthetic traffic, or quota/AUP evasion. |
| D-31 | Xray pin verified locally: v26.11.9, `Xray-linux-64.zip`, SHA-256 from `.dgst` | Locked (Phase 2, 7 Dec 2026) | Tag page Latest, 9 Nov 2026 05:31, commit `676eaf6`; `.dgst` SHA2-256 `b651f7e1d9966ee2c1b1ee1bf8b52c72771824d3065dce96bbc8bcc19ed95f82` matched the downloaded zip byte-for-byte. Hard-coded only in `src/xray-binary.js` with source/tag/date labels; every download re-verifies against the live `.dgst` and cross-checks the pin. Only linux-64/x64 supported; arm64 asset name never guessed. Re-check before release: a withdrawn/superseded pin must be re-pinned. |
| D-32 | Generated configs use `streamSettings.method` naming only | Locked (Phase 2, 7 Dec 2026) | Empirically proven: `method` and legacy `network` both accepted and both carry traffic; `method` is the current documented naming. Never emit both keys (ambiguous). |
| D-33 | Binary acquisition: stdlib-only ZIP extraction, HTTPS download + `.dgst` verify, provisioned-path override, disabled mode | Locked (Phase 2, 7 Dec 2026) | `src/xray-binary.js`. No new dependency, no curl/wget primary mechanism, no shell. `XRAY_BIN_DIR` defaults to `os.tmpdir()/edgeharbor-xray`; `XRAY_BIN_PATH` override validated as an executable regular file passing `xray version` for the pinned version; `XRAY_ENABLED=false` disables acquisition. Failures are explicit; no partial executable is left. Enzonic gates (exec/filesystem/egress) still UNKNOWN — see §7.4. |
| D-34 | Stats via `xray api statsquery` CLI, parsed `user>>>email>>>traffic>>>uplink/downlink`; failures are `ok:false`, never zeros | Locked (Phase 2, 7 Dec 2026) | No invented gRPC client, no new dependency. Counters reset on Xray restart — Phase 3 polling must treat missing counters as "no traffic since restart". `statsUserOnline` omitted (defaults false; unneeded). |
| D-35 | No `dns` object in generated configs; DNS/UDP-53 unclaimed | Locked (Phase 2, 7 Dec 2026) | `dns.servers` variants pass `-test` but no tunneled DNS query was proven. Do not claim DNS behavior until a tunneled query is proven locally and on Enzonic. |
| D-36 | XHTTP `mode:"packet-up"` only; WS + XHTTP independently enableable via `XRAY_TRANSPORTS` | Locked (Phase 2, 7 Dec 2026) | Both transports proven end-to-end locally through the Node ingress (real Xray client binary, local HTTP target, stats increase). `auto`/`stream-up`/`stream-one` untested and not emitted. Transports validated from env (`XRAY_TRANSPORTS`, default `ws,xhttp`); invalid values fail fast naming the variable only. |
| D-37 | Freedom outbound keeps empty settings (private targets blocked); loopback allow exists ONLY as a test seam | Locked (Phase 2, 7 Dec 2026) | The empty-settings block is Xray's documented default and is preserved in production configs. `testOnlyAllowLoopback`/`allowLoopbackForTests` are test-only, never settable from env or `server.js`. |
| D-38 | Manager does not auto-start and does not restore last-good on boot; last-known-good persisted in DB (`xray_state`, migration 002) | Locked (Phase 2, 7 Dec 2026) | No subscriber records exist yet; Phase 3 owns applying a validated client set and decides boot-restore. Config file on disk is a cache only; DB is authoritative. Bounded restarts: max 3, backoff 1s/2s/4s, then `failed`. Port pre-check + API readiness verification (a second instance on occupied ports prints `Xray started` without failing synchronously). |
| D-39 | Tunnel-level client-abort propagation is UNPROVEN (Xray-governed timing) | Open finding (Phase 2, 7 Dec 2026) | Probing: destroying the client-side HTTP request did not close the destination connection within 30 s on either transport. Node-side abort handling IS proven against stub upstreams (destroy upstream on client close). Do not claim prompt tunnel cancellation; Phase 3/7 may investigate. An aborted fetch does not kill the data plane and a fresh fetch still works (tested). |
| D-40 | `xray_state` is the only new Phase 2 table; stats/polling tables belong to Phase 3 | Locked (Phase 2, 7 Dec 2026) | Migration `002_xray_state.sql`: `id=1`, `config_json`, `xray_version`, `applied_at`, `updated_at`. Never edit an applied migration; `001_initial.sql` untouched. |
| D-41 | Config rebuild policy: startup + lifecycle + state-flip, full active set only, no start when empty | Locked (Phase 3, 7 Dec 2026) | Supersedes the no-auto-start part of D-38 for the subscriber-present case only. On startup, `server.js` rebuilds after listen: with ≥1 active subscriber the validated set is applied (Xray starts); with none, Xray stays stopped and the skip is recorded. Every lifecycle change that can affect active-ness and every poll tick where a state flips triggers a serialized rebuild of the COMPLETE active set via `applyConfig` (no incremental API). Xray disabled / no data plane / no active subscribers = recorded skip. applyConfig failure keeps last-known-good, is recorded as config-stale with the error code, and is audited; it never rolls back the committed DB change. Rebuild never throws. |
| D-42 | Manual endpoints: port fixed to 443; sni/host_header default from host; localhost/private rejected | Locked (Phases 3–5, 7 Dec 2026) | INTERFACE-SPEC §2.7 fixes the port at 443 in v1; the range validation therefore accepts only 443. `sni` defaults to the hostname (required explicitly when the host is an IP); `host_header` defaults to the host. Hostnames/IPs only — no scheme, path, query, fragment, credentials, or whitespace; `localhost`/`.local`/loopback/private/link-local/unspecified addresses rejected. No probing/fetching/scanning. Primary endpoint always comes from `PUBLIC_BASE_URL` and is not editable. |
| D-43 | Derived per-session CSRF token (HMAC over the stored session token hash) | Locked (Phase 5, 7 Dec 2026) | Admin GET pages recompute the form CSRF token from `admin_sessions.token_hash` + `APP_ENCRYPTION_KEY` (purpose `csrf-session`); verification still compares the SHA-256 hash against `csrf_token_hash`, as in Phase 1. No plaintext token is stored, no DB write happens on GETs, and the token dies with the session. Login returns the derived token; logout verification is unchanged. |
| D-44 | Backup format: `ehbk1` AES-256-GCM envelope, key derived from `APP_ENCRYPTION_KEY`, no passphrase | Locked (Phase 5, 7 Dec 2026) | File: `ehbk1:<nonce-b64>:<tag-b64>:<data-b64>`; key = HMAC-derived (`backup-v1`) from `APP_ENCRYPTION_KEY`, never embedded. Payload: `{format:"edgeharbor-backup", version:1, createdAt, data:{subscribers, subscriber_usage, endpoints, audit_events, accounting_state}}`. UUIDs stay in eh1 encrypted form; tokens stay as hashes; no plaintext secret. Restore validates format/shape/UUID-decryptability BEFORE any change, then replaces those five tables in one transaction; administrator/session/rate-limit/`xray_state` rows are never restored. No passphrase: INTERFACE-SPEC §2.10 requires only a purpose-derived key from `APP_ENCRYPTION_KEY`, and SECURITY.md requires the same. |
| D-45 | QR codes: `qrcode` 1.5.4 (MIT), inline SVG, one QR per VLESS URI | Locked (Phase 4, 7 Dec 2026) | Evaluated empirically 7 Dec 2026 in a scratch dir on Node 24.22.1: `npm install qrcode@1.5.4` succeeded; `toString(..., {type:'svg'})` produced deterministic SVG (byte-identical on repeat) for a sample VLESS URI and a valid PNG data URL; `create()` reported a 49-module code. Pure JavaScript (deps: pngjs, yargs, dijkstrajs — no native bindings). No QR is ever generated for a subscription URL blob or multiple links; each QR encodes exactly one `vless://` URI. If the library is unavailable at runtime, the portal renders the links without QR codes and says so. License re-check belongs to Phase 7. |
| D-46 | Subscription/portal route shapes and formats | Locked (Phase 4, 7 Dec 2026) | Tokens are path segments only, never query strings. `GET /sub/:token` = Base64 subscription (de-facto client convention); `/sub/:token/links` = plain URIs; `/sub/:token/clash` = Mihomo YAML; `/sub/:token/singbox` = sing-box JSON. `GET /portal/:token` = read-only Persian RTL portal. No `profile-update-interval` header is emitted (no spec requires it). Invalid token = generic 404; inactive subscriber = explicit 403, never links. Every request re-validates token hash + state + usage from the DB; no credential caching. Token-guessing is rate-limited per peer IP (scopes `subscription`/`portal`, same persistent mechanism as login). |
| D-47 | Profile output fields: only verified fields; sing-box WS-only; Mihomo XHTTP >=1.19.22 | Locked (Phase 4, 7 Dec 2026) | VLESS URIs emit only `encryption`, `security`, `sni`, `type`, `host`, `path`, `mode` (xhttp). No `flow` on ws/xhttp, no REALITY/Vision/gRPC params, no `allowInsecure`, no `alpn`/`fp` (unverified for this topology). TLS/sni/host reflect the client-facing ingress (`PUBLIC_BASE_URL`/endpoint), never loopback. Mihomo: `ws-opts`/`xhttp-opts` per clash docs, `mode: packet-up`. sing-box: WebSocket transport only; XHTTP endpoints are omitted (never an `xhttp` transport, never faked as WS when WS is not enabled). If only XHTTP is enabled, sing-box output has empty `outbounds`. See docs/COMPATIBILITY.md. |
| D-48 | Poller restart semantics: absent counter zeroes last-seen; smaller counter = restart delta | Locked (Phase 3, 7 Dec 2026) | A counter absent for a subscriber with non-zero last-seen zeroes the last-seen counters (totals untouched) so the next sample counts from zero — this closes the "restart + identical traffic = lost delta" case found in integration testing. A present-but-smaller counter is a restart: delta = current value, accumulated usage never decreases, one `stats.restart_detected` audit event. A manual usage reset sets last-seen to NULL (re-baseline on next sample) instead of zeroing, so pre-reset Xray traffic is not counted as new usage. Failed polls change no counter/total and only record failure state. |
| D-49 | Admin `datetime-local` expiry is interpreted as UTC | Locked (Phase 5, 7 Dec 2026) | The edit/create forms say "UTC" next to the field; the submitted wall time is parsed as UTC and stored as epoch milliseconds. This follows INTERFACE-SPEC §2.5 ("interpreted and stored as UTC") literally; no Tehran-offset conversion is applied. Revisit only with an explicit spec change. |
| D-50 | Flaky backup test: probabilistic no-op tamper | Locked (Phase 6, 8 Dec 2026) | The tamper test replaced one base64 character with fixed `A`; when the original character was already `A` (~1/64, measured 4/200) the file was the valid original and restore correctly returned 303. Fix is test-only: flip a decoded ciphertext byte and assert inequality. The assertion (200 + error + DB unchanged) was not weakened. Production restore code was correct. |
| D-51 | Restore upload cap raised 1 MiB → 8 MiB | Locked (Phase 6, 8 Dec 2026) | Exports are uncapped, so a valid >1 MiB export could never be restored (413). 8 MiB bounds the admin-only authenticated upload while leaving room for thousands of records; marked `shortcut:` (no streaming restore). |
| D-52 | Dashboard counts computed exactly in SQL | Locked (Phase 6, 8 Dec 2026) | `subscriberStateCounts` uses one CASE query with the `stateFor` precedence; the dashboard no longer counts from a capped 500-row fetch. The subscriber list's in-memory state filter remains a marked shortcut at the ~50-subscriber planned load. |
| D-53 | One-time token page: copy buttons + script-permitting CSP | Locked (Phase 6, 8 Dec 2026) | The page shipped the copy script with no copy buttons and a CSP blocking inline scripts. It now renders copy buttons for token/Base64 link/portal link and is served with the portal CSP variant. |
| D-54 | Foreign keys enforced on the local engine; remote unverified | Locked (Phase 6, 8 Dec 2026) | Verified empirically: `PRAGMA foreign_keys = 1` on the local libSQL/SQLite engine; orphan usage inserts and parent deletes fail. Whether the managed remote sqld engine enforces FKs the same way is unverified and stays an owner-deployment check. No PRAGMA or schema change was needed. |
| D-55 | Mission Phases 6–7 are hardening/validation, NOT Roadmap Phase 6 | Locked (Phase 6–7, 8 Dec 2026) | Roadmap Phase 6 is the DEFERRED Cloudflare Worker connector and remains deferred. The mission's "Phase 6 — Hardening" and "Phase 7 — Final validation + release prep" are validation work on Phases 1–5; they tick only the non-owner items of Roadmap Phase 7. No Cloudflare work was done. |
| D-56 | `npm audit` owed; registry audit endpoint blocked in the build sandbox | Open (Phase 7, 8 Dec 2026) | `npm audit` returned 403 `policy_denied` from the sandbox registry proxy; no audit result exists and none is claimed. Versions/licenses recorded in docs/DEPENDENCIES.md; a fresh audit on an unrestricted machine or in CI is required before release. |

## 2. Database decision

The prior local SQLite / better-sqlite3 plan is not a valid persistence assumption for Enzonic Deploy because public Deploy documentation does not document a durable local volume.

Current Enzonic Databases documentation lists managed libSQL over HTTPS and PostgreSQL with TLS endpoints. The preferred option to evaluate first is libSQL because it is the closest managed fit to the existing SQLite logical model. PostgreSQL remains the alternative if the remote libSQL client or transaction model is unsuitable.

Selected in Phase 1 (7 Dec 2026): remote libSQL via `@libsql/client` 0.18.0 — see D-25 and §7 for the evidence. better-sqlite3 is a local SQLite driver and must not be treated as a remote libSQL driver; it was removed from `package.json` in Phase 1. Select the DB engine and exact client before implementing persistent data access.

## 3. Host compatibility gates

### R-01 — Xray executable and process model

Enzonic Deploy documents Node/Express servers and Server Mode, but its public documentation does not confirm arbitrary executable binaries, Node child_process permissions, or a supported multi-process supervision model. Verify the pinned official Xray binary can be included, executed, supervised, and shut down within one Server Mode instance. If not, stop and ask the project owner. Do not silently implement VLESS in Node or change the hosting target.

### R-02 — Memory budget

The Free Server Mode allowance is 512 MB for the instance. Node, Xray (if approved), database clients, in-memory requests, and concurrent streams share this budget. Do not retain the old 50-subscriber / 10-session figure as a capacity promise. Benchmark before making any sizing claim.

### R-03 — Outbound TCP and UDP

The app needs the network behavior required by its approved data plane. Deploy documents public web ingress and server mode; unrestricted outbound raw TCP and UDP sockets are not specified. Verify destination TCP and UDP DNS separately. Do not infer egress capability from the separate Enzonic VPS or Node.js Hosting products.

### R-04 — WebSocket and XHTTP ingress

Enzonic explicitly lists WebSocket servers as a Server Mode use case. Test WebSocket upgrade and real bidirectional traffic. XHTTP needs HTTP streaming, cancellation, backpressure, and potentially specific ALPN behavior; these are not guaranteed by the public Deploy docs. If the ingress buffers or changes semantics, stop and present evidence before changing the transport design.

### R-05 — Persistent storage

Deploy provides immutable deployments and rollback but does not publish a persistent application-volume contract. Use a managed remote database. Evaluate Enzonic libSQL over HTTPS or PostgreSQL. Recheck free database limits, TLS requirements, connection pool behavior, one-day backup retention, and five-minute idle scale-to-zero behavior.

### R-06 — Node runtime and native dependencies

Enzonic's public Deploy pages do not publish a definitive Node runtime support matrix for this app. A sample deployment shows Node 22 functions, which does not prove what Server Mode uses. Confirm the exact runtime. The current package engine requirement (>=24) and better-sqlite3 native dependency may need a separately authorized metadata/dependency change; do not assume they work.

### R-07 — Host policy

The current public Enzonic Terms page includes a statement that proxy/VPN/tunnel software such as Xray or V2Ray is allowed on Enzonic servers when not used maliciously. However, the page describes Enzonic game-server hosting and does not clearly establish whether the same statement specifically governs Enzonic Deploy. Confirm that the Deploy service permits this application before production release. Never use it for attacks, port scanning, spam, DDoS, hiding abuse, or evading restrictions.

### R-08 — Sleep behavior

Free Server Mode sleeps after 15 minutes without requests. This issue is explicitly deferred by the project owner. Do not add synthetic traffic, bots, artificial keep-alives, or other workarounds. The separate Enzonic Databases free tier also scales to zero after five minutes without connections; its impact is deferred for later evaluation.

### R-09 — Host region and service limits

Current Enzonic public docs say Deploy and Databases are running in the United States, with Europe and Asia listed as coming soon. This may change. Record the actual deployment region and current quota at acceptance time.

## 4. Client compatibility decisions

- sing-box output contains WebSocket only. Its current documented V2Ray transport list does not include XHTTP.
- Mihomo XHTTP output remains conditional on actual Enzonic streaming support and exact client-version testing.
- v2rayN compatibility is determined by the selected core, not the application name alone.
- No client is declared supported until the generated profile imports and carries real traffic with a recorded version.

## 5. Evidence and validation

- Documentation establishes only what the provider explicitly publishes.
- A local test does not prove Enzonic process, network, streaming, or persistence behavior.
- Provider capabilities that are undocumented remain unverified until a user-authorized host test or written provider confirmation proves them.
- Do not claim real-host, real-client, persistence-after-redeploy, or end-to-end compatibility from documentation alone.
- The project owner performs final real-world acceptance and records exact environment/software versions, results, limitations, and failures.

## 7. Phase 0/1 reconciliation and evidence (7 Dec 2026)

Research syntheses dated 7 Dec 2026 (Enzonic, Xray-core/clients, Ponytail) were used for Phase 0/1. No live Enzonic test, login, or deployment occurred; every host-critical Enzonic fact remains UNKNOWN per the Enzonic research (port variable, Node version, binary/child_process, egress, UDP DNS, HTTP/2+ALPN, filesystem, 512 MB accounting, Deploy scope of the Terms §4 Xray allowance). Unknown was never converted to supported.

### 7.1 Database evaluation evidence

Evaluated 7 Dec 2026 on Node 24.22.1 in a scratch directory outside the repository tree (no local PostgreSQL server, no Docker, no `psql` on the machine):

- `@libsql/client` 0.18.0: `npm install` completed with prebuilt native bindings (`linux-x64-gnu`/`linux-x64-musl`), no native build step. Against a temporary local `file:` database: `batch()` of CREATE + INSERT succeeded; a `batch()` containing a duplicate-primary-key statement threw `SQLITE_CONSTRAINT` and left the earlier insert unapplied (atomic); an interactive `transaction('write')` rollback left no row and a commit persisted the row; the temporary database file was deleted afterwards. Creating clients with `https://` and `libsql://` URLs against an unreachable host failed with a network (`fetch failed`) error, not a native-loading crash — remote mode is HTTP-based.
- `pg` 8.23.1: pure JavaScript, no native build; import and pool creation worked, but every query failed with `ECONNREFUSED` because no PostgreSQL server exists in this environment, so pg transactions, pooling, and migrations could not be tested locally or in CI without provisioning a server. That untestability, plus the need for a provisioned server for every test run, is why pg was rejected for Phase 1 despite its maintenance record. libSQL was chosen because it matches the Enzonic Databases first candidate (libSQL 0.24 over HTTPS:443), the SQLite-shaped logical model, and the transactional behavior proven above. Remote libSQL behavior (latency, scale-to-zero wake, interactive-transaction limits) is still UNVERIFIED and must be proven against a real Enzonic database before release.
- KDF: built-in `crypto.scrypt` async, OWASP parameters N=2^17, r=8, p=1, `maxmem` 256 MiB, PHC-style stored string, salt >=16 bytes, `timingSafeEqual` verify, max 2 concurrent verifications (128 MiB per hash on a 512 MB instance). Built-in `crypto.argon2` exists on the local Node 24.22.1 but was NOT chosen: Enzonic's Node version is unknown, so Argon2id availability on the host cannot be assumed.

Dialect adaptations from DATA-MODEL.md in migration `001_initial.sql`: timestamps are INTEGER epoch milliseconds throughout (as DATA-MODEL.md already specifies for `auth_rate_limits`); `admin_sessions` gains `csrf_token_hash` (hash of the per-session CSRF token, never the token itself) and `idle_expires_at` (explicit idle deadline alongside absolute `expires_at`); `auth_rate_limits` gains `lockouts` (count of entered lockouts, driving the doubling lockout duration, capped). In Phase 1 the idle deadline is fixed at login (30 minutes) because the only session-using route is logout, which revokes immediately; sliding idle extension on authenticated activity arrives with the Phase 5 admin routes, after auth + CSRF verification. Subscriber/endpoint/audit tables were NOT created in Phase 1; they belong to Phases 3/5 and will be appended as later migrations.

### 7.2 Contradiction reconciliation (C-01–C-13)

| ID | Contradiction | Resolution (docs govern intent) |
|---|---|---|
| C-01 | Inherited `server.js` WAS the forbidden custom Node VLESS/TCP/UDP proxy. | Removed in Phase 1. The relay, header parser, and UDP code were deleted; no custom proxy logic remains in Node. Xray remains the only planned data plane, gated on Phase 0 host proof (Phase 2). |
| C-02 | Host-derived subscription origin vs `PUBLIC_BASE_URL`-only. | `PUBLIC_BASE_URL` is the only canonical origin. Config rejects startup in production if it is missing/invalid; no Host/Forwarded header is ever used to derive it. Subscription endpoints do not exist until Phase 4. |
| C-03 | WS path default `/` vs fixed `/ws` (+`/xhttp`). | Fixed paths `/ws` and `/xhttp` per PROJECT-SPEC. In Phase 1 both return 404 (no data plane yet); they must never return 200 or fake data. |
| C-04 | Inherited routes vs spec routes. | Phase 1 ships only `/healthz`, `/readyz`, `/setup`, `/login`, `/logout`, `/setup-recovery`. Unknown paths return 404. Spec route groups for admin/portal/subscription belong to later phases. |
| C-05 | Single shared UUID vs per-subscriber UUID + separate hashed token. | Single-UUID env var removed with the inherited server. Per-subscriber UUID/token is Phase 3 work; no subscriber code exists in Phase 1. |
| C-06 | Remote catalog polling (preferred.js) prohibited by PROJECT-SPEC/SECURITY/D-16. | Removed, not kept silently: `preferred.js` and `preferred-catalog.json` deleted in Phase 1; reason recorded here and in NOTICE.md. Manual endpoints replace them in later phases. |
| C-07 | Dummy `127.0.0.1:80` node on empty list forbidden. | Removed with the inherited subscription code. Phase 1 serves no subscription data; failures return explicit errors, never fake nodes. |
| C-08 | `engines >=24` unproven; dead `better-sqlite3`; broken `admin:reset-password` script. | `engines` pinned to tested `24.x` (D-28); `better-sqlite3` and `ws` removed from dependencies; the broken script target removed (recovery is the env-var endpoint, D-22). |
| C-09 | INTERFACE-SPEC §2.2 local-CLI recovery vs SECURITY/D-22 Enzonic-compatible recovery. | SECURITY/DECISIONS govern. §2.2 corrected to the env-var recovery endpoint; no local CLI/SSH claim remains. |
| C-10 | NOTICE.md `legacy/` claim false (no `legacy/` dir) + missing `better-sqlite3` mention. | NOTICE.md corrected in Phase 1: the false `legacy/` paragraph removed; baseline dependencies (`ws` 8.23.1, `better-sqlite3` 13.2.0, both removed in Phase 1) recorded accurately. |
| C-12 | INTERFACE-SPEC "encrypted SQLite backup" vs remote durable DB. | PROJECT-SPEC/ARCHITECTURE govern. §2.10 re-specified as an encrypted export of durable records from the remote DB; format/implementation is Phase 5. |
| C-13 | preferred.js comment vs code early-return on `yx`. | Moot: preferred.js was removed (C-06). |

### 7.3 Shortcuts introduced in Phase 1

Each `shortcut:` marker in code carries both its limit and its upgrade trigger (Ponytail). Markers introduced: single-process in-memory scrypt semaphore (limit: per-process only; upgrade when more than one instance ever exists — not on the Free single-instance target); libSQL interactive-transaction single-writer use (limit: sequential Phase 1 auth flows only; upgrade if concurrent transactions are ever needed); fixed lockout schedule in `auth_rate_limits` (limit: doubling capped at 120 minutes; upgrade if abuse patterns require adaptive limits); `/readyz` DB ping per request (limit: one `SELECT 1` per readiness probe; upgrade if probe volume grows). No shortcut cuts trust-boundary validation, security, or accessibility.

### 7.4 Phase 2 evidence — local proof only (7 Dec 2026)

Phase 2 was implemented under the mission authorization (D-30) as **local proof only**. The PROJECT-SPEC Xray gate ("verify against Enzonic Deploy before implementing") is NOT satisfied: no Enzonic deployment, login, or live test occurred, and every host gate in §3/R-01–R-09 remains UNKNOWN. Nothing in Phase 2 is a production-readiness claim. The spec text was not rewritten to pretend otherwise; this section records the deviation plainly.

Local evidence (pinned binary v26.11.9 in /tmp only; real server + real client binaries over loopback; local HTTP target; no public traffic):

- Pin re-check: tag page Latest, 9 Nov 2026 05:31, commit `676eaf6`; `Xray-linux-64.zip` 16,754,078 bytes; `.dgst` SHA2-256 verified byte-for-byte (see D-31). Binary, geodata, and downloads never entered the repo.
- Config naming: `method` and `network` both accepted and both carry traffic; configs emit `method` only (D-32). `xray run -test`: exit 0 + `Configuration OK.` valid, exit 23 invalid; hangs without `-config`.
- Lifecycle: config-test-before-activation (bad config never activates, last-good preserved in DB); start/stop leaves no orphan; invalid input never touches a running child; same-config no-op; port-in-use fails explicitly with rollback to last-good; SIGKILL crash restarts with a new pid; repeated startup failure exhausts 3 bounded restarts and ends `failed`. SIGTERM exits code 0 in 2–3 ms. Manager does not auto-start (D-38).
- Traffic: WS and XHTTP both carry a real fetch through the Node ingress (official Xray client binary → Node `/ws` or `/xhttp` → Xray server → local target on 127.0.0.2), response body asserted, per-user stats counters increase and are attributed to the right synthetic stats-id email. Streaming: first bytes arrive before the target finishes (both transports); 1.28 MB upload streams without whole-body buffering. Unavailable plane: WS upgrade refused 503, XHTTP 502, disabled transport 404 — never hanging, never fake 101.
- Stats: `statsquery` parsing proven; dead API returns `ok:false`; counters reset on restart (documented constraint for Phase 3).
- Not proven: tunnel-level abort propagation within 30 s (D-39); DNS through the tunnel (D-35); `auto`/`stream-up`/`stream-one` XHTTP modes; real clients beyond the official Xray client binary; production TLS/ingress; any Enzonic behavior.
- Shortcuts introduced in Phase 2 (each marked `shortcut:` in code with limit + upgrade trigger): pinned version/asset/hash constants verified 7 Dec 2026 (not a live lookup — upgrade if the pin is withdrawn/superseded); test-only loopback-allow seam (never production); port pre-check TOCTOU race mitigated by post-spawn API readiness verification; XHTTP 30 s upstream-header timeout only with no idle timeout on proxied streams; on-demand stats via `queryStats` with no background poller (Phase 3 owns sampling); manager does not auto-start/restore last-good on boot.
- CI blocker unchanged: `.github/workflows/ci.yml` exists locally only; pushing workflow files via the connector returns 403. It was left untouched. No CI run exists on the remote; never claim CI green.

## 7.5 Phase 3–5 evidence — local proof only (7 Dec 2026)

Phases 3–5 were implemented under the mission authorization (D-30) as **local proof only**. No Enzonic deployment, login, or live test occurred; no real Mihomo/sing-box/v2ray client imported a generated profile; no real TLS ingress was exercised. Every host gate in §3/R-01–R-09 and every client row in docs/COMPATIBILITY.md marked UNKNOWN stays UNKNOWN. Nothing here is a production-readiness claim.

Local evidence (Node 24.22.1, temp libSQL file DBs, pinned Xray binary v26.11.9 in /tmp only):

- Full suite: `npm test` = 119 tests, 119 pass, 0 fail, 0 skipped (~50 s). Phase 2's 75 tests all still pass; 44 new tests cover state precedence, lifecycle/audit transactions, endpoint validation, poller delta/restart/failure semantics, rebuild policy, profile shapes, portal/subscription HTTP behavior, admin UI flows, and backup/restore roundtrips.
- Poller + rebuild integration with the real binary: real WS traffic through the official Xray client accumulated into `subscriber_usage`; an Xray stop/restart preserved totals across an empty poll; post-restart traffic added deltas on top (this run found the identical-traffic loss case that D-48 closes). A startup-rebuild test proved the empty-set skip and the active-set start.
- Subscription outputs were asserted exactly (URI field order/encoding, YAML structure, sing-box JSON parse, Base64 round-trip, sing-box never containing xhttp). QR generation was verified empirically with `qrcode` 1.5.4 (see D-45); no client ever scanned a code.
- Admin UI flows were exercised over HTTP: session + derived CSRF, every form posting to a real handler, dashboard numbers matching DB fixtures, audit-page redaction (no UUID/token/password in HTML), backup tamper/wrong-key rejection with the DB unchanged.
- Shortcuts introduced in Phases 3–5: in-memory state filtering in `listSubscribers` (marked `shortcut:` in code — fine at ~50 subscribers; upgrade past a few hundred rows). The single-writer interactive-transaction pattern from Phase 1 is reused for lifecycle writes (unchanged, already marked in `src/db.js`); the manager `ports` constructor option exists for tests only and the production defaults are unchanged; empty-poll last-seen zeroing intentionally records no separate restart audit event (the zeroing itself is the record; upgrade if restart forensics are ever required).
- CI blocker unchanged: `.github/workflows/ci.yml` exists locally only; pushing workflow files via the connector returns 403. It was left untouched. No CI run exists on the remote; never claim CI green.
- Not proven: any Enzonic behavior; Mihomo >=1.19.22 / stock sing-box / v2rayN import or traffic; TLS-terminated ingress behavior for WS/XHTTP; DNS through the tunnel; tunnel-level abort timing (D-39, unchanged); backup restore against a real remote Enzonic database or a redeploy; 512 MB behavior with Node + Xray + QR generation.

## 7.6 Phase 6–7 hardening + final validation — local proof only (8 Dec 2026)

Phases 6–7 in the mission sense (D-55) hardened Phases 1–5 and prepared
release documentation. No Enzonic deployment, login, or live test occurred;
no real client imported a profile; every host gate stays UNKNOWN.

Local evidence (Node 24.22.1, temp libSQL file DBs, pinned Xray binary
v26.11.9 re-established in /tmp only: zip + `.dgst` re-downloaded over
HTTPS, SHA-256 verified byte-for-byte against the `.dgst`
`b651f7e1…ed95f82`, only the `xray` executable extracted):

- Full suite with the fixture present: 119 tests, 119 pass, 0 fail,
  0 skipped, on five consecutive runs before the Phase 6 fixes (the 20
  skips the coordinator saw earlier were the absent /tmp fixture, not
  passes). After the Phase 6 fixes the suite is 128 tests; closing
  counts are recorded in the Phase 6–7 handoff report.
- Flaky backup test investigated and fixed at the root cause (D-50);
  backup isolation runs green repeatedly afterwards.
- Hardening fixes: one-time-page copy buttons + CSP (D-53), exact SQL
  dashboard counts (D-52), 8 MiB restore cap (D-51), logger secret
  scrubbing, rate-limit insert-race fallback, stale `shortcut:` marker
  refreshed, checkbox CSS fix, upgrade-refusal reason text. Regression
  tests added for every fix.
- FK enforcement verified empirically on the local engine (D-54);
  migration atomicity/idempotency re-verified including migration 003.
- A 40-second XHTTP dribble through the real Xray client + Node ingress
  survived the 30-second request timeout (all 9 chunks); long-lived
  tunnel behavior beyond 40 s and through the real ingress remains
  unverified.
- Startup smoke with a temp file DB: `/healthz` 200, `/readyz` 200,
  SIGTERM exit 0, no orphan Xray. Local RSS (development mode, local
  file DB, no traffic load): Node ~81 MiB idle, ~82 MiB with Xray
  running (~32 MiB) and one active subscriber — LOCAL ONLY, never an
  Enzonic measurement; transient scrypt hashing (up to ~128 MiB per
  concurrent verification, max 2) is the main headroom risk.
- Ponytail Full review + audit run over the whole repo (docs/
  PONYTAIL-REVIEW.md, docs/PONYTAIL-AUDIT.md, 8 Dec 2026); every
  Must-fix dispositioned. Debt scan: 10 `shortcut:` markers, all with
  limit + upgrade trigger, 0 `ponytail:` markers, 0 no-trigger rows.
- Dependency/license review: 51 packages recorded in
  docs/DEPENDENCIES.md; NOTICE.md updated for `qrcode` + transitives.
  `npm audit` blocked (D-56).
- Owner-led deploy checklist + environment reference written as
  docs/DEPLOY-ENZONIC.md (not executed). Security review written as
  docs/SECURITY-REVIEW.md (code review only, no penetration test).
- CI blocker unchanged: `.github/workflows/ci.yml` exists locally only;
  pushing workflow files via the connector returns 403. Per the owner's
  00:15 instruction (8 Dec 2026) this is a browser-required item for a
  browser-capable agent. No CI run exists; CI green is not claimed.
- Not proven: any Enzonic behavior; real-client imports/traffic;
  TLS-terminated ingress; DNS through the tunnel; tunnel disconnect
  timing (D-39, unchanged); remote-DB FK/batch/transaction semantics;
  512 MB behavior under real load; screen-reader accessibility pass.

## 8. Change control

To add a feature or change a locked decision:
1. Describe the user need and concrete case.
2. Identify security, performance, compatibility, privacy, host-policy, and maintenance costs.
3. Update this register and the affected product documents.
4. Define acceptance tests.
5. Obtain explicit product-owner approval before implementation.

Ponytail Full remains mandatory throughout. A scope change is not an excuse for speculative layers or dependencies.
