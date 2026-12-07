# Acceptance Criteria

Status: required test contract. Last reviewed 2026-12-07.

A build, process start, generated config, or HTTP 200 response is not enough. Features are complete only when their relevant criteria pass.

## Final user-led end-to-end acceptance

The project owner runs these checks after implementation, on the actual selected deployment host. These checks are not a pre-coding gate and must not be reported as passed by an agent that did not execute them.

| ID | Scenario | Pass condition |
|---|---|---|
| E2E-01 | Pinned Xray binary | Correct host binary runs; exact version and checksum recorded |
| E2E-02 | Config validation | Xray config-test accepts valid config and rejects invalid config |
| E2E-03 | WebSocket through public ingress | Exact client handshake and bidirectional traffic succeed |
| E2E-04 | XHTTP through public ingress | Exact client handshake and bidirectional traffic succeed without whole-body buffering |
| E2E-05 | Early data and malformed input | Supported behavior works; malformed data fails safely |
| E2E-06 | API isolation | Xray API is reachable from loopback only |
| E2E-07 | Per-user statistics | Known test bytes appear in the expected user counters |
| E2E-08 | Stats and persistence after restart | Stored usage is not reset |
| E2E-09 | Durable storage | SQLite survives process restart and deployment restart/redeploy |
| E2E-10 | Host compliance | Binary, process, storage, networking, and usage comply with current host terms |
| E2E-11 | Client compatibility | Exact supported client versions import profiles and carry real traffic |
| E2E-12 | Recovery | Backup restores into a clean DATA_DIR and a restored subscriber reconnects |

Record host/product, OS/architecture, Node and Xray versions, Xray checksum, exact client/core versions, XHTTP mode/ALPN, successful client/transport pairs, tests not run, and observed limits. No local test or HTTP 200 response substitutes for this evidence.

## Admin and first-run
- Fresh DB plus valid SETUP_TOKEN creates first admin.
- Setup is unavailable after admin exists, including reuse of old setup token.
- Missing/invalid APP_ENCRYPTION_KEY fails safely and does not silently generate a replacement.
- Wrong passwords are rejected and rate-limited persistently across process restart.
- The sixth failed attempt inside the configured five-attempt window is rate-limited; the rate-limit table stores only HMACed peer identities.
- Password change requires the current password and revokes all active sessions.
- Emergency password reset is available only through the local CLI and revokes all sessions; there is no public reset route.
- Passwords shorter than 12 characters are rejected.
- Production session cookie is HttpOnly, Secure, SameSite=Strict.
- Invalid/expired sessions fail.
- State changes without CSRF token fail.
- Non-admin cannot access admin UI/API.
- Passwords, cookie values, UUIDs, subscription tokens, and Cloudflare tokens never appear in logs.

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
- Known test traffic reflected by Xray stats.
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
- Mihomo YAML passes native validation and carries real traffic for each included transport.
- XHTTP never appears in sing-box output.
- Disabled, expired, archived, quota-exceeded, or revoked subscriber receives no active profile.
- Disabled endpoints are omitted.
- Invalid token returns generic not-found.
- Subscription responses use no-store.
- Public hostname comes from PUBLIC_BASE_URL or validated endpoint only, never request Host.
- Generation failure never returns a dummy localhost node.

## Endpoint manager
- Reject malformed host, invalid IP, URL paths/schemes, credentials, whitespace, and invalid ports.
- v1 port 443 only.
- TLS server name required; certificate validation stays enabled.
- Duplicate endpoints rejected.
- Disabled endpoints omitted.
- Endpoint creation does not scan or fetch remote endpoints.

## Xray lifecycle
- Valid candidate config applies.
- Invalid candidate leaves last known-good active.
- Process exit visible in dashboard/log.
- Restart backoff bounded.
- SIGTERM shuts down Node, Xray, SQLite cleanly.
- Xray API and internal inbounds are not public.
- Database state rebuilds active user set after restart.

## Worker connector (Phase 6)
- Token saved encrypted and masked after save.
- Token absent from logs/responses/errors.
- Test Worker can be created, updated, disabled, deleted.
- Only /ws and /xhttp forwarded.
- /admin, /api, /setup, /portal, /sub, and unknown paths denied.
- Real client traffic works through Worker to origin.
- Origin Xray still records subscriber traffic.
- Worker stores no subscriber UUIDs, user records, tokens, or counters.
- No DNS or unrelated account settings changed.

## Persistence and recovery
- Database survives app and deployment restart.
- Backup created without logging its contents.
- Backup download produces an authenticated encrypted file; tampering and wrong-key restores fail without changing the active DB.
- Restore tested into clean DATA_DIR.
- Encryption key mismatch detected before readiness.
- Xray config regenerated and validated after restore.
- At least one restored subscriber reconnects.
- Missing/corrupt backup fails without overwriting current DB.

## Approved v1 baseline
- Linux deployment reference with Node.js 26.x primary and Node.js 24.x minimum compatibility.
- Persian (fa-IR) RTL interface; no remote fonts, scripts, or analytics.
- Initial sizing scenario: 50 subscriber records and 10 concurrent sessions, measured on the selected deployment; this is not a guaranteed limit.
- Optional legacy UUID import creates the first subscriber only after explicit operator confirmation; old usage is not imported.

## Release evidence
Record commit, Node version, host OS/architecture, Xray version/checksum, exact Mihomo/sing-box/v2rayN versions and cores, passed transport/client pairs, tests not run, and known quota/hosting limits.
Never claim all clients supported or exact quota unless evidence proves it.
