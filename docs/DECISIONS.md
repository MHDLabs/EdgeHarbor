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

## 8. Change control

To add a feature or change a locked decision:
1. Describe the user need and concrete case.
2. Identify security, performance, compatibility, privacy, host-policy, and maintenance costs.
3. Update this register and the affected product documents.
4. Define acceptance tests.
5. Obtain explicit product-owner approval before implementation.

Ponytail Full remains mandatory throughout. A scope change is not an excuse for speculative layers or dependencies.
