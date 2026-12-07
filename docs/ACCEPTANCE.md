# Acceptance Criteria

Status: required test contract for Enzonic Deploy Free. Last reviewed 2026-12-07.

A build, process start, generated config, or HTTP 200 response is not enough. Features are complete only when their relevant criteria pass on the actual Enzonic target.

## Enzonic host acceptance

| ID | Scenario | Pass condition |
|---|---|---|
| HOST-01 | Correct product and plan | Deployment is Enzonic Deploy Free (Hobby), not Node.js Hosting, game hosting, or VPS. |
| HOST-02 | Server Mode | Build/runtime logs confirm Server Mode and exactly one instance. |
| HOST-03 | Runtime version | Actual Node.js version is recorded; package engine requirements are compatible. |
| HOST-04 | Listener port | App listens on the platform-assigned port using the verified runtime variable/bind behavior. |
| HOST-05 | Public HTTPS | Public URL/domain is served by Enzonic HTTPS ingress; app does not bind public 443 itself. |
| HOST-06 | WebSocket ingress | Real WSS handshake and bidirectional application traffic work through the public ingress. |
| HOST-07 | Xray execution | If selected, pinned official Xray binary executes and Node can supervise its process safely. |
| HOST-08 | Memory | Node plus Xray (if selected) plus concurrent streams remain within the 512 MB Server Mode allowance with measured headroom. |
| HOST-09 | Outbound TCP | Approved data-plane destination TCP connections work on the actual target. |
| HOST-10 | Outbound UDP | DNS UDP works only if verified; otherwise the feature remains disabled/not supported. |
| HOST-11 | XHTTP ingress | If enabled, streaming, cancellation, backpressure, mode, and ALPN work end-to-end without whole-body buffering. |
| HOST-12 | Durable database | Production data resides in the approved remote managed database and survives app restart and redeploy. |
| HOST-13 | Provider policy | Current Enzonic terms and acceptable-use applicability to Deploy have been checked; no abuse or evasion behavior exists. |
| HOST-14 | Deployment immutability | Rollback/redeploy does not erase or corrupt authoritative application data. |
| HOST-15 | Secret configuration | Production secrets are configured through Enzonic environment variables and are absent from source and logs. |

The Enzonic Free Server Mode sleep after 15 minutes is explicitly deferred. It is not an acceptance requirement for the current phase. No test or workaround may generate synthetic traffic to keep the service awake. The separate database idle sleep is also deferred for later evaluation.

## Final user-led end-to-end acceptance

The project owner runs these checks after implementation. An agent must not report them as passed unless it actually performed them on the selected Enzonic project.

> Local-equivalent note (Phase 2, 7 Dec 2026): local equivalents of E2E-01 (pin + checksum), E2E-02 (config-test accept/reject), E2E-06 (loopback-only API in generated config), and E2E-07 (known traffic in the right user's counters) were proven locally only — see docs/DECISIONS.md §7.4. The host rows below remain owner-led and unrun; none is passed.

| ID | Scenario | Pass condition |
|---|---|---|
| E2E-01 | Pinned Xray binary | Correct runtime binary runs; exact version and checksum recorded. |
| E2E-02 | Config validation | Xray config-test accepts valid config and rejects invalid config. |
| E2E-03 | WebSocket through public ingress | Exact client handshake and bidirectional traffic succeed. |
| E2E-04 | XHTTP through public ingress | Exact client handshake and bidirectional streaming succeed, if enabled. |
| E2E-05 | Early data and malformed input | Supported behavior works; malformed data fails safely. |
| E2E-06 | API isolation | Xray API is reachable from loopback only. |
| E2E-07 | Per-user statistics | Known test bytes appear in the expected user counters. |
| E2E-08 | Stats and persistence after restart | Stored usage is not reset. |
| E2E-09 | Persistent data across redeploy | Subscriber/admin/config data remains available after redeploy and rollback. |
| E2E-10 | Host compliance | Binary, process, storage, networking, resource use, and traffic comply with current host terms. |
| E2E-11 | Client compatibility | Exact supported client versions import profiles and carry real traffic. |
| E2E-12 | Recovery | Backup restores into a clean approved database and a restored subscriber reconnects. |

Record host/product/plan, region, Node version, data-plane/Xray version and checksum, exact client/core versions, database engine/client, XHTTP mode/ALPN, memory use, bandwidth use, successful client/transport pairs, tests not run, and observed limits.

## Admin and first-run

- Fresh remote DB plus valid SETUP_TOKEN creates first admin.
- Setup is unavailable after admin exists, including reuse of old setup token.
- Missing/invalid APP_ENCRYPTION_KEY fails safely and does not silently generate a replacement.
- Wrong passwords are rejected and rate-limited persistently across app restart.
- Password change requires the current password and revokes all active sessions.
- Emergency password recovery uses only a mechanism actually available and approved for Enzonic Deploy; do not assume SSH or a local CLI.
- Passwords are at least 12 characters.
- Production session cookie is HttpOnly, Secure, SameSite=Strict.
- Invalid/expired sessions fail.
- State changes without CSRF token fail.
- Non-admin cannot access admin UI/API.
- Passwords, cookie values, UUIDs, subscription tokens, database credentials, and Cloudflare tokens never appear in logs.

## Subscriber lifecycle

- Creation generates unique UUID and a separate unique subscription token.
- Raw subscription token is not stored; UUID is encrypted at rest.
- Duplicate UUID is rejected.
- Editing name/quota/expiry does not rotate credentials.
- Disable removes ability to start new connections.
- Re-enable works only if expiry/quota allow.
- UUID rotation invalidates old connection credential.
- Token rotation invalidates old portal/subscription links.
- Archive removes access and preserves accounting history.
- Usage reset requires explicit confirmation and writes an audit event.

## Traffic and quota

- Upload/download stored separately as integer bytes.
- Known test traffic reflected by Xray stats, if Xray passes host gate.
- Counter increases add only delta.
- Counter reset does not subtract persisted usage.
- Missing/failed stats do not reset usage or reactivate users.
- Finite quota blocks new sessions after measured threshold.
- NULL quota means unlimited; zero quota blocks.
- Lowering quota below current usage makes user quota-exceeded.
- Raising quota may reactivate a manually enabled, unexpired user.
- No automatic daily/monthly reset.
- UI says sampling can overshoot between polls and may not immediately close existing sessions.

## Subscriptions and clients

- VLESS URI/Base64 imports in a pinned target client.
- sing-box JSON imports and includes WebSocket only.
- Mihomo WebSocket YAML passes native validation and carries real traffic.
- Mihomo XHTTP output appears only after HOST-11 passes.
- XHTTP never appears in sing-box output while upstream docs do not support it.
- Disabled, expired, archived, quota-exceeded, or revoked subscriber receives no active profile.
- Disabled endpoints are omitted.
- Invalid token returns generic not-found.
- Subscription responses use no-store.
- Public hostname comes from PUBLIC_BASE_URL or validated endpoint only, never request Host.
- Generation failure never returns a dummy localhost node.

## Endpoint manager

- Reject malformed host, invalid IP, URL paths/schemes, credentials, whitespace, and invalid ports.
- Public port/hostname matches what Enzonic ingress actually provides.
- TLS server name required; certificate validation stays enabled.
- Duplicate endpoints rejected.
- Disabled endpoints omitted.
- Endpoint creation does not scan or fetch remote endpoints.

## Data-plane lifecycle

- Valid candidate config applies.
- Invalid candidate leaves last known-good active.
- Process exit visible in dashboard/log.
- Restart behavior is bounded and compatible with the host lifecycle.
- Xray API and internal inbounds are not public.
- Database state rebuilds active user set after app/Xray restart and redeploy.

## Worker connector (Phase 6)

- Token saved encrypted and masked after save.
- Token absent from logs/responses/errors.
- Test Worker can be created, updated, disabled, deleted.
- Only explicitly approved proxy paths forwarded.
- /admin, /api, /setup, /portal, /sub, and unknown paths denied.
- Real client traffic works through Worker to origin.
- Origin Xray still records subscriber traffic.
- Worker stores no subscriber UUIDs, user records, tokens, or counters.
- No unrelated account settings or host restrictions changed.

## Persistence and recovery

- Database is the approved Enzonic-managed remote service, not deployment-local SQLite.
- Database survives app restart and redeploy.
- Backup export does not log its contents.
- Backup download produces an authenticated encrypted file; tampering and wrong-key restores fail without changing active data.
- Restore tested against a clean database/branch.
- Encryption key mismatch detected before readiness.
- Xray config regenerated and validated after restore if Xray is selected.
- At least one restored subscriber reconnects.
- Missing/corrupt backup fails without overwriting current data.

## Release evidence

Record commit, actual Enzonic product/plan/region, Node version, database engine/client, Xray version/checksum if used, exact Mihomo/sing-box/v2rayN versions and cores, memory/bandwidth observations, passed transport/client pairs, tests not run, and known host limitations.

Never claim all clients supported, exact quota, or host capability unless evidence proves it.
