# Development Roadmap

Status: planning baseline. Last reviewed 2026-12-07.

The standalone pre-implementation Phase 0 was removed by product-owner decision. Implementation proceeds through Phases 1–6. Real deployment and end-to-end client traffic validation are performed by the project owner in Phase 7.

Phases are sequential. A phase is not complete because code exists; its exit criteria must pass. Keep each task small and reviewable under Ponytail.

## Phase 1 — Application foundation

Tasks:
- [ ] Set Node.js 26.x as primary and Node.js 24.x as minimum compatibility; align package metadata and scripts.
- [ ] Pin better-sqlite3 13.2.0 and its lockfile dependencies.
- [ ] Implement DATA_DIR and DB initialization.
- [ ] Add numbered transactional schema migrations.
- [ ] Add APP_ENCRYPTION_KEY validation and AES-256-GCM helper.
- [ ] Add first-run setup gated by SETUP_TOKEN, with optional one-time legacy UUID import path reserved for Phase 3.
- [ ] Add password hashing, login, sessions, logout, CSRF, and persistent rate limits.
- [ ] Add authenticated password change, session-wide revocation, and local-only emergency reset command.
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
- [ ] Add focused automated tests for ingress routing, streaming cancellation, backpressure, and malformed upgrades; defer live client traffic tests to Phase 7.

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
- [ ] Add output snapshot tests; defer pinned-client import and traffic tests to Phase 7.

Exit: every output imports into the claimed client; sing-box never gets XHTTP; disabled/expired/revoked users get no active profile; token rotation invalidates old links; output is not cacheable.

## Phase 5 — Admin UI and operations

Tasks:
- [ ] Dashboard.
- [ ] Subscriber list/detail/edit/disable/rotate/reset/archive flows.
- [ ] Endpoint list and validation.
- [ ] Xray status/version/error visibility.
- [ ] Recent audit events and redacted operational logs.
- [ ] Encrypted database backup download and validated restore upload using a key derived from APP_ENCRYPTION_KEY.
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
- [ ] Add automated Worker route, deny-list, and API error-path tests; defer real client traffic through Worker to Phase 7.

Exit: test Worker deploy/update/disable/delete works; token never leaks; only proxy paths forward; origin records stats; no unrelated account resources change.

## Phase 7 — User-led end-to-end validation and release hardening

Tasks:
- [ ] Run full automated tests.
- [ ] Run Ponytail audit and review.
- [ ] Project owner runs real client traffic for each supported client/transport pair on the selected deployment host.
- [ ] Project owner verifies public TLS ingress, WebSocket upgrades, XHTTP streaming/ALPN, and bidirectional traffic.
- [ ] Project owner verifies host policy compliance, executable Xray binary, durable storage, and restart/redeploy behavior.
- [ ] Project owner records exact host, OS/architecture, Xray and client versions, and observed limits.
- [ ] Project owner verifies backup/restore on a clean environment.
- [ ] Test shutdown, Xray crash, config failure, DB failure, stats failure.
- [ ] Check dependency licenses and update NOTICE.md.
- [ ] Verify clean-host deployment docs.
- [ ] Publish limitations and backup guidance.

Release gate: the project owner has completed the real-world acceptance checklist and there are no unresolved Must Fix security, data-loss, protocol, persistence, or compatibility findings. Automated tests and code review do not substitute for this final external validation.

## Explicitly deferred
Payments, Telegram automation, multi-server support, user self-registration, multiple admins, connection/device limits, automatic endpoint scanning, more proxy protocols, and automatic quota cycles are not v1 roadmap items. Add only after a separate product-spec change.
