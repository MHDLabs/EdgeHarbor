# Development Roadmap

Status: Enzonic-first planning baseline. Phase 0/1 foundation work (docs reconciliation + control-plane foundation) was implemented 7 Dec 2026; every Enzonic host gate below remains UNVERIFIED — no live Enzonic test, login, or deployment has occurred. Last reviewed 2026-12-07.

The primary delivery target is Enzonic Deploy Free (Hobby), Server Mode. The project is an advanced evolution of the original CFnew fork, not a generic VPS management panel.

Work must stay within the product-owner's explicit authorization: documentation and review do not authorize application-code changes, except for the single mission authorization recorded in docs/DECISIONS.md (D-30), which covers this EdgeHarbor mission only.

## Phase 0 — Enzonic feasibility gate

This gate must be resolved before implementing components that depend on undocumented host behavior. Research syntheses on Enzonic, Xray-core/clients, and Ponytail were received 7 Dec 2026 and are summarized in docs/REFERENCES.md; they establish what is documented vs UNKNOWN but prove nothing about the live host. All gate items below remain open.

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

Status: implemented 7 Dec 2026 (local tests only; host gates still open). The inherited custom Node proxy, remote catalog polling, and dummy node were removed; see docs/DECISIONS.md §7.

Tasks:
- [x] Confirm the supported Node runtime and align the project runtime requirement through an explicitly authorized configuration change. (Locally tested major only: Node 24.22.1; Enzonic runtime still UNKNOWN — gate R-06 open.)
- [x] Establish the single Server Mode entrypoint and assigned-port behavior. (PORT, then SERVER_PORT, then 3000; port variable still UNKNOWN.)
- [x] Select the remote managed database and client before implementing persistent state. (Remote libSQL via `@libsql/client` 0.18.0; remote behavior unverified.)
- [x] Add numbered migrations for the selected database.
- [x] Add APP_ENCRYPTION_KEY validation and AES-256-GCM helper.
- [x] Add first-run setup gated by SETUP_TOKEN.
- [x] Add password hashing, login, sessions, logout, CSRF, and persistent rate limits.
- [x] Define emergency password recovery using only mechanisms available on Enzonic Deploy. (Env-var `RECOVERY_TOKEN` + `/setup-recovery`; no local CLI.)
- [x] Add liveness/readiness distinction.
- [x] Test encryption, setup lockout, password verification, sessions, CSRF, and migrations.
- [ ] Prove user/admin data survives application restart and redeploy. (Requires a real remote Enzonic database; local temp-DB restart persistence is tested, redeploy survival is NOT proven.)

Exit: one Enzonic Server Mode instance starts on the assigned port; remote DB is authoritative; first admin can be safely created; secrets are handled correctly; data survives redeploy; no VPS-only dependency exists. — Exit NOT yet met: the Enzonic runtime, port variable, and remote-DB survival parts are unverified.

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

> Phase 2 local-proof note (7 Dec 2026): the local items above (pin, checksum, config generation, validation/last-known-good, bounded lifecycle, loopback API, WS, XHTTP packet-up) were implemented and tested locally only — see docs/DECISIONS.md §7.4. The host items (Enzonic execution, ingress traffic, egress, DNS UDP, memory) remain OPEN and their checkboxes are deliberately left unticked. Phase 2 does not meet this exit; it is local proof awaiting owner deployment.

## Phase 3 — Subscriber lifecycle and traffic

Status: implemented and locally tested 7 Dec 2026 (see docs/DECISIONS.md §7.5); Enzonic/client parts remain open below.

Tasks:
- [x] Add subscriber CRUD and state precedence.
- [x] Generate/encrypt UUIDs and generate/hash independent subscription tokens.
- [x] Synchronize users through the documented local Xray API if Phase 2 passed. (Full active-set rebuild via `applyConfig`; local proof with the real binary.)
- [x] Query StatsService and persist deltas transactionally.
- [x] Enforce disable, expiry, quota-exceeded, token rotation, UUID rotation, and archive.
- [x] Test counter resets, missing counters, restarts, duplicate actions, database failures, and API failures.
- [ ] Prove the same behavior against the real Enzonic host (remote DB, real ingress, real restart/redeploy).

Exit: remote DB is authoritative after restart/redeploy; disabled/expired/quota-exceeded/archived users cannot start new sessions; usage survives normal restarts; stats errors do not clear usage or reactivate users; quota caveat is visible. — Exit NOT yet met: the Enzonic runtime/remote-DB parts are unverified (local proof only).

## Phase 4 — Subscription engine and subscriber portal

Status: implemented and locally tested 7 Dec 2026 (see docs/DECISIONS.md §7.5); client import/traffic tests remain owner-led.

Tasks:
- [x] Add token-protected subscription endpoints.
- [x] Generate VLESS URI/Base64.
- [x] Generate sing-box WebSocket-only JSON.
- [x] Generate Mihomo WebSocket YAML.
- [x] Add Mihomo XHTTP output only after Phase 2 proves XHTTP. (Local proof only; XHTTP output follows the Mihomo >=1.19.22 documented shape.)
- [x] Filter by enabled endpoint and supported transport.
- [x] Add read-only portal, usage/expiry, copy actions, QR.
- [x] Add output snapshot tests and pinned-client import/traffic tests. (Output shape tests pass; pinned-client import/traffic tests are NOT done — owner-led, see docs/COMPATIBILITY.md.)
- [ ] Prove every output imports into a real client and carries traffic (owner-led, E2E-11).

Exit: every output imports into the claimed client; disabled/expired/revoked users get no active profile; token rotation invalidates old links; output is not cacheable. — Exit NOT yet met: no real client has imported any output.

## Phase 5 — Admin UI and operations

Status: implemented and locally tested 7 Dec 2026 (see docs/DECISIONS.md §7.5); backup/restore against a real remote database remains owner-led.

Tasks:
- [x] Dashboard.
- [x] Subscriber list/detail/edit/disable/rotate/reset/archive flows.
- [x] Endpoint list and validation.
- [x] App and data-plane status/error visibility.
- [x] Recent audit events and redacted operational logs.
- [x] Encrypted export and validated restore for the selected managed database. (Format + validation + transactions proven locally against temp file DBs; NOT proven against a real remote Enzonic database.)
- [x] Accessible responsive styling and self-hosted assets.
- [x] Recovery procedure that does not require assumed SSH/root access. (Phase 1 env-var recovery; Phase 5 adds authenticated password change.)
- [ ] Prove backup/restore against the selected remote database and after redeploy (owner-led, E2E-12).

Exit: actions are authenticated, CSRF-protected, validated, audited; no secrets leak; keyboard/narrow-screen access works; backup and restore are proven against the selected database. — Exit NOT yet met: the remote-database proof is unverified.

## Phase 6 — Cloudflare Worker connector — DEFERRED (not approved v1 work)

DEFERRED 7 Dec 2026 (see docs/DECISIONS.md D-29). The Cloudflare Worker connector is optional future scope only. It is NOT part of the active v1 roadmap, and no agent should treat the tasks below as work to do. They are retained here only as a record of the deferred design. The Worker boundary note in docs/ARCHITECTURE.md §11 is deferred-only.

Deferred tasks (do not implement without a separate product-spec change and explicit owner approval):
- [ ] Confirm minimum current Cloudflare API permissions.
- [ ] Add encrypted token storage/account connection.
- [ ] Add fixed Worker source and path allowlist.
- [ ] Add deploy/update/disable/delete using documented APIs.
- [ ] Set origin credential as Worker secret.
- [ ] Add deployment status/errors.
- [ ] Deny admin/setup/API/portal/sub paths.
- [ ] Add automated Worker route, deny-list, and API error-path tests.

Deferred exit: test Worker deploy/update/disable/delete works; token never leaks; only approved proxy paths forward; origin records stats; no unrelated account resources change; no host restriction is bypassed.

## Phase 7 — User-led end-to-end validation and release hardening

> Naming note (8 Dec 2026, D-55): this Roadmap Phase 7 is the release-validation phase. The mission's "Phase 6 — Hardening" and "Phase 7 — Final validation" (8 Dec 2026) are the hardening/validation work on Phases 1–5 recorded in docs/DECISIONS.md §7.6; Roadmap Phase 6 (Cloudflare) above stays DEFERRED and untouched.

Tasks:
- [x] Run full automated tests. (8 Dec 2026: 119 tests green on five consecutive runs with the Xray fixture present, then 128 after Phase 6 fixes — local only.)
- [x] Run Ponytail audit and review. (8 Dec 2026: docs/PONYTAIL-REVIEW.md + docs/PONYTAIL-AUDIT.md; every Must-fix dispositioned.)
- [ ] Project owner runs real client traffic for each supported client/transport pair on Enzonic Deploy Free.
- [ ] Verify WSS, data-plane egress, XHTTP if enabled, and actual client interoperability.
- [ ] Verify data persistence after app restart and redeploy.
- [ ] Verify Xray process lifecycle if selected.
- [ ] Verify current Enzonic terms/acceptable-use compliance, including provider clarification where needed.
- [ ] Record actual runtime version, region, memory, bandwidth, database engine, and observed limits.
- [ ] Project owner verifies backup/restore on a clean environment.
- [ ] Test shutdown, process crash, config failure, database failure, stats failure. (Local equivalents pass in the automated suite + Phase 6 smoke/dribble probes; the Enzonic/host parts remain owner-led.)
- [x] Check dependency licenses and update NOTICE.md. (8 Dec 2026: docs/DEPENDENCIES.md + NOTICE.md; `npm audit` still owed — D-56.)
- [x] Verify clean Enzonic deployment docs. (8 Dec 2026: docs/DEPLOY-ENZONIC.md written as an owner-led checklist; NOT executed — no deployment occurred.)
- [ ] Publish limitations and recovery guidance. (Limitations/recovery are written in docs/DEPLOY-ENZONIC.md §6–§7 and README; publication happens with the release, after owner deployment.)

Release gate: there are no unresolved Must Fix security, data-loss, host-policy, process, network, persistence, or compatibility findings. Automated tests and code review do not substitute for real Enzonic and client validation.

## Explicitly deferred

The 15-minute Free Server Mode sleep/wake behavior is explicitly deferred by the project owner. Do not add synthetic traffic, artificial keep-alives, bots, or other workarounds. Revisit it later as a separate product/platform decision.

Also deferred: any effect of the free managed database's five-minute idle scale-to-zero behavior, multi-host support, paid Enzonic tiers, payments, Telegram automation, multi-server support, user self-registration, multiple admins, connection/device limits, automatic endpoint scanning, more proxy protocols, and automatic quota cycles. Add only after a separate product-spec change.
