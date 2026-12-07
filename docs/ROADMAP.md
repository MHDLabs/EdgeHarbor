# Development Roadmap

Status: Enzonic-first planning baseline. Last reviewed 2026-12-07.

The primary delivery target is Enzonic Deploy Free (Hobby), Server Mode. The project is an advanced evolution of the original CFnew fork, not a generic VPS management panel.

No implementation phase has started. Work must stay within the product-owner's explicit authorization: documentation and review do not authorize application-code changes.

## Phase 0 — Enzonic feasibility gate

This gate must be resolved before implementing components that depend on undocumented host behavior.

Tasks:
- [ ] Confirm from the Enzonic project/build output which Node.js version Server Mode actually uses.
- [ ] Confirm the assigned listener-port environment variable and required bind address.
- [ ] Confirm whether the intended application and its proxy use are permitted specifically under Enzonic Deploy terms. Public policy text is not enough if its applicability to Deploy is unclear.
- [ ] Verify whether the runtime can execute a pinned official Xray binary and whether Node child_process is supported for process supervision.
- [ ] Verify required runtime file creation/permissions and confirm no assumption of persistent local volumes.
- [ ] Select and test a durable managed database candidate: Enzonic libSQL over HTTPS or PostgreSQL.
- [ ] Verify outbound destination TCP and UDP DNS separately.
- [ ] Verify WSS upgrade and real bidirectional traffic through the public ingress.
- [ ] Determine whether XHTTP streaming, cancellation, backpressure, and required ALPN survive ingress.
- [ ] Estimate Node + data-plane memory against the 512 MB Server Mode allowance.
- [ ] Record all evidence, unknowns, and failed checks in docs/DECISIONS.md.

Gate behavior:
- A capability is not considered supported because it works locally or is possible on a VPS.
- Provider documentation or owner-authorized real-host testing must prove each required capability.
- If Xray or required networking is not supported, stop and ask the project owner. Do not silently write a custom proxy or move the target to VPS.
- Do not create a disposable code probe or change application code without explicit owner permission.
- The 15-minute Server Mode sleep issue is explicitly deferred. No keep-alive workaround is allowed.

## Phase 1 — Enzonic application foundation

Tasks:
- [ ] Confirm the supported Node runtime and align the project runtime requirement through an explicitly authorized configuration change.
- [ ] Establish the single Server Mode entrypoint and assigned-port behavior.
- [ ] Select the remote managed database and client before implementing persistent state.
- [ ] Add numbered migrations for the selected database.
- [ ] Add APP_ENCRYPTION_KEY validation and AES-256-GCM helper.
- [ ] Add first-run setup gated by SETUP_TOKEN.
- [ ] Add password hashing, login, sessions, logout, CSRF, and persistent rate limits.
- [ ] Define emergency password recovery using only mechanisms available on Enzonic Deploy.
- [ ] Add liveness/readiness distinction.
- [ ] Test encryption, setup lockout, password verification, sessions, CSRF, and migrations.
- [ ] Prove user/admin data survives application restart and redeploy.

Exit: one Enzonic Server Mode instance starts on the assigned port; remote DB is authoritative; first admin can be safely created; secrets are handled correctly; data survives redeploy; no VPS-only dependency exists.

## Phase 2 — Approved proxy data-plane integration

Tasks:
- [ ] Proceed only if Phase 0 proves Xray executable and child-process support.
- [ ] Pin official release and runtime architecture.
- [ ] Verify SHA-256 and executable permissions.
- [ ] Generate Xray config from trusted records.
- [ ] Add config validation and last-known-good handling.
- [ ] Add bounded lifecycle and loopback-only API.
- [ ] Add VLESS WebSocket path first.
- [ ] Add XHTTP only if ingress streaming is proven.
- [ ] Add DNS-only UDP policy only if outbound UDP is verified.
- [ ] Test actual WSS, XHTTP (if enabled), TCP egress, and DNS UDP on Enzonic.
- [ ] Test memory use with the approved Server Mode allowance.

Exit: only the approved official proxy core carries bidirectional traffic through Enzonic public ingress; unverified features are disabled or explicitly blocked; no custom protocol implementation is introduced as a workaround.

## Phase 3 — Subscriber lifecycle and traffic

Tasks:
- [ ] Add subscriber CRUD and state precedence.
- [ ] Generate/encrypt UUIDs and generate/hash independent subscription tokens.
- [ ] Synchronize users through the documented local Xray API if Phase 2 passed.
- [ ] Query StatsService and persist deltas transactionally.
- [ ] Enforce disable, expiry, quota-exceeded, token rotation, UUID rotation, and archive.
- [ ] Test counter resets, missing counters, restarts, duplicate actions, database failures, and API failures.

Exit: remote DB is authoritative after restart/redeploy; disabled/expired/quota-exceeded/archived users cannot start new sessions; usage survives normal restarts; stats errors do not clear usage or reactivate users; quota caveat is visible.

## Phase 4 — Subscription engine and subscriber portal

Tasks:
- [ ] Add token-protected subscription endpoints.
- [ ] Generate VLESS URI/Base64.
- [ ] Generate sing-box WebSocket-only JSON.
- [ ] Generate Mihomo WebSocket YAML.
- [ ] Add Mihomo XHTTP output only after Phase 2 proves XHTTP.
- [ ] Filter by enabled endpoint and supported transport.
- [ ] Add read-only portal, usage/expiry, copy actions, QR.
- [ ] Add output snapshot tests and pinned-client import/traffic tests.

Exit: every output imports into the claimed client; disabled/expired/revoked users get no active profile; token rotation invalidates old links; output is not cacheable.

## Phase 5 — Admin UI and operations

Tasks:
- [ ] Dashboard.
- [ ] Subscriber list/detail/edit/disable/rotate/reset/archive flows.
- [ ] Endpoint list and validation.
- [ ] App and data-plane status/error visibility.
- [ ] Recent audit events and redacted operational logs.
- [ ] Encrypted export and validated restore for the selected managed database.
- [ ] Accessible responsive styling and self-hosted assets.
- [ ] Recovery procedure that does not require assumed SSH/root access.

Exit: actions are authenticated, CSRF-protected, validated, audited; no secrets leak; keyboard/narrow-screen access works; backup and restore are proven against the selected database.

## Phase 6 — Cloudflare Worker connector (optional)

Tasks:
- [ ] Confirm minimum current Cloudflare API permissions.
- [ ] Add encrypted token storage/account connection.
- [ ] Add fixed Worker source and path allowlist.
- [ ] Add deploy/update/disable/delete using documented APIs.
- [ ] Set origin credential as Worker secret.
- [ ] Add deployment status/errors.
- [ ] Deny admin/setup/API/portal/sub paths.
- [ ] Add automated Worker route, deny-list, and API error-path tests.

Exit: test Worker deploy/update/disable/delete works; token never leaks; only approved proxy paths forward; origin records stats; no unrelated account resources change; no host restriction is bypassed.

## Phase 7 — User-led end-to-end validation and release hardening

Tasks:
- [ ] Run full automated tests.
- [ ] Run Ponytail audit and review.
- [ ] Project owner runs real client traffic for each supported client/transport pair on Enzonic Deploy Free.
- [ ] Verify WSS, data-plane egress, XHTTP if enabled, and actual client interoperability.
- [ ] Verify data persistence after app restart and redeploy.
- [ ] Verify Xray process lifecycle if selected.
- [ ] Verify current Enzonic terms/acceptable-use compliance, including provider clarification where needed.
- [ ] Record actual runtime version, region, memory, bandwidth, database engine, and observed limits.
- [ ] Project owner verifies backup/restore on a clean environment.
- [ ] Test shutdown, process crash, config failure, database failure, stats failure.
- [ ] Check dependency licenses and update NOTICE.md.
- [ ] Verify clean Enzonic deployment docs.
- [ ] Publish limitations and recovery guidance.

Release gate: there are no unresolved Must Fix security, data-loss, host-policy, process, network, persistence, or compatibility findings. Automated tests and code review do not substitute for real Enzonic and client validation.

## Explicitly deferred

The 15-minute Free Server Mode sleep/wake behavior is explicitly deferred by the project owner. Do not add synthetic traffic, artificial keep-alives, bots, or other workarounds. Revisit it later as a separate product/platform decision.

Also deferred: any effect of the free managed database's five-minute idle scale-to-zero behavior, multi-host support, paid Enzonic tiers, payments, Telegram automation, multi-server support, user self-registration, multiple admins, connection/device limits, automatic endpoint scanning, more proxy protocols, and automatic quota cycles. Add only after a separate product-spec change.
