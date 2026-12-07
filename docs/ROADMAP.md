# Development Roadmap

Status: planning baseline. Last reviewed 2026-12-07.

Phases are sequential. A phase is not complete because code exists; its exit criteria must pass. Keep each task small and reviewable under Ponytail.

## Phase 0 — Architecture proof (no product implementation)

Purpose: prove risky runtime assumptions before building around them.

Tasks:
- [ ] Verify official Xray binary runs on the target Linux host and architecture.
- [ ] Create minimal Xray VLESS WebSocket and XHTTP configs.
- [ ] Put Node HTTP ingress in front of Xray.
- [ ] Prove WebSocket upgrade and bidirectional traffic.
- [ ] Prove XHTTP streaming with no whole-body buffering.
- [ ] Test XHTTP with exact Mihomo release and actual host ingress/ALPN.
- [ ] Test WebSocket with exact sing-box and Mihomo releases.
- [ ] Test v2rayN + Xray core if available.
- [ ] Verify HandlerService add/remove user.
- [ ] Verify StatsService per-user upload/download counters.
- [ ] Verify counter behavior across clean Xray restart.
- [ ] Verify SQLite data survives app and deployment restart.
- [ ] Verify host policy, binary execution, process lifetime, storage, TLS, WebSocket upgrade, HTTP streaming.
- [ ] If Worker remains desired, verify Cloudflare API scopes and forwarding with a test account.

Exit criteria:
- Both transports carry real application traffic end to end.
- Usage counters reflect known test traffic and can be reconciled after restart.
- Database survives restart/redeploy.
- Xray API is private.
- Host permits service and meets persistence/streaming requirements.
- No synthetic traffic or idle-wake workaround is needed.

Stop if XHTTP cannot be reliably passed through chosen ingress. Revise architecture before implementation; do not implement a custom XHTTP protocol.

## Phase 1 — Application foundation

Tasks:
- [ ] Set supported Node baseline and package scripts.
- [ ] Add the minimum maintained SQLite driver.
- [ ] Implement DATA_DIR and DB initialization.
- [ ] Add numbered transactional schema migrations.
- [ ] Add APP_ENCRYPTION_KEY validation and AES-256-GCM helper.
- [ ] Add first-run setup gated by SETUP_TOKEN.
- [ ] Add password hashing, login, sessions, logout, CSRF, and rate limits.
- [ ] Add liveness/readiness distinction.
- [ ] Test encryption, setup lockout, password verification, sessions, CSRF, and migrations.

Exit: fresh install creates one admin; setup cannot be repeated; secrets handled correctly; DB/session survive restart; unauthorized and CSRF requests fail.

## Phase 2 — Xray process and data plane

Tasks:
- [ ] Add pinned official release manifest.
- [ ] Add checksum-verified install.
- [ ] Generate Xray config.
- [ ] Add config validation and atomic replacement.
- [ ] Add start/stop/readiness/bounded restart/shutdown.
- [ ] Add loopback-only API.
- [ ] Add VLESS WS and XHTTP inbounds.
- [ ] Add DNS-only UDP policy.
- [ ] Add separate HTTP streaming and WebSocket ingress paths.
- [ ] Add real client integration tests with exact versions.

Exit: Node does not parse VLESS or dial client-selected TCP destinations; both transports carry bidirectional traffic; invalid config does not replace last good config; Xray API is not public.

## Phase 3 — Subscriber lifecycle and traffic

Tasks:
- [ ] Add subscriber CRUD and state precedence.
- [ ] Generate/encrypt UUIDs and generate/hash independent subscription tokens.
- [ ] Synchronize users through HandlerService.
- [ ] Query StatsService and persist deltas transactionally.
- [ ] Enforce disable, expiry, quota-exceeded, token rotation, UUID rotation, and archive.
- [ ] Test counter resets, missing counters, restarts, duplicate actions, and API failures.

Exit: DB is authoritative after restart; disabled/expired/quota-exceeded/archived users cannot start new sessions; usage survives normal restart; stats errors do not clear usage or reactivate users; quota caveat visible.

## Phase 4 — Subscription engine and subscriber portal

Tasks:
- [ ] Add token-protected subscription endpoints.
- [ ] Generate VLESS URI/Base64.
- [ ] Generate sing-box WebSocket-only JSON.
- [ ] Generate Mihomo WS and XHTTP YAML.
- [ ] Filter by enabled endpoint and supported transport.
- [ ] Add read-only portal, usage/expiry, copy actions, QR.
- [ ] Add output snapshot tests and pinned-client import tests.

Exit: every output imports into the claimed client; sing-box never gets XHTTP; disabled/expired/revoked users get no active profile; token rotation invalidates old links; output is not cacheable.

## Phase 5 — Admin UI and operations

Tasks:
- [ ] Dashboard.
- [ ] Subscriber list/detail/edit/disable/rotate/reset/archive flows.
- [ ] Endpoint list and validation.
- [ ] Xray status/version/error visibility.
- [ ] Recent audit events and redacted operational logs.
- [ ] Database backup and restore.
- [ ] Accessible responsive styling and self-hosted assets.

Exit: actions are authenticated, CSRF-protected, validated, audited; no secrets leak; keyboard/narrow-screen access works; restore reproduces users and Xray state.

## Phase 6 — Cloudflare Worker connector (optional)

Tasks:
- [ ] Confirm minimum current Cloudflare API permissions.
- [ ] Add encrypted token storage/account connection.
- [ ] Add fixed Worker source and path allowlist.
- [ ] Add deploy/update/disable/delete using documented APIs.
- [ ] Set origin credential as Worker secret.
- [ ] Add deployment status/errors.
- [ ] Deny admin/setup/API/portal/sub paths.
- [ ] Test real client traffic through Worker to origin.

Exit: test Worker deploy/update/disable/delete works; token never leaks; only proxy paths forward; origin records stats; no unrelated account resources change.

## Phase 7 — Release hardening

Tasks:
- [ ] Run full automated tests.
- [ ] Run Ponytail audit and review.
- [ ] Run real client traffic for each supported pair.
- [ ] Test backup/restore on a clean environment.
- [ ] Test shutdown, Xray crash, config failure, DB failure, stats failure.
- [ ] Check dependency licenses and update NOTICE.md.
- [ ] Verify clean-host deployment docs.
- [ ] Publish limitations and backup guidance.

Release gate: no unresolved Must Fix security, data-loss, protocol, persistence, or compatibility finding.

## Explicitly deferred
Payments, Telegram automation, multi-server support, user self-registration, multiple admins, connection/device limits, automatic endpoint scanning, more proxy protocols, and automatic quota cycles are not v1 roadmap items. Add only after a separate product-spec change.
