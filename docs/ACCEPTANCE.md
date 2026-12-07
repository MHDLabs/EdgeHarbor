# Acceptance Criteria

Status: required test contract. Last reviewed 2026-12-07.

A build, process start, generated config, or HTTP 200 response is not enough. Features are complete only when their relevant criteria pass.

## Phase 0 technical proof

| ID | Scenario | Pass condition |
|---|---|---|
| P0-01 | Pinned Xray binary | Correct host binary runs; version and checksum recorded |
| P0-02 | Config validation | Xray config-test accepts valid config and rejects invalid config |
| P0-03 | WebSocket through Node | Client handshake and bidirectional traffic succeed |
| P0-04 | XHTTP through Node | Client handshake and bidirectional traffic succeed without whole-body buffering |
| P0-05 | Early data | Exact supported behavior works; malformed data fails safely |
| P0-06 | API isolation | Xray API reachable from loopback only |
| P0-07 | Per-user stats | Known test bytes appear in the expected user counters |
| P0-08 | Stats after restart | Stored usage is not reset |
| P0-09 | Durable storage | SQLite survives process and deployment restart |
| P0-10 | Host compliance | Binary, process, storage, networking, and usage comply with host terms |

## Admin and first-run
- Fresh DB plus valid SETUP_TOKEN creates first admin.
- Setup is unavailable after admin exists, including reuse of old setup token.
- Missing/invalid APP_ENCRYPTION_KEY fails safely and does not silently generate a replacement.
- Wrong passwords are rejected and rate-limited.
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
- Restore tested into clean DATA_DIR.
- Encryption key mismatch detected before readiness.
- Xray config regenerated and validated after restore.
- At least one restored subscriber reconnects.
- Missing/corrupt backup fails without overwriting current DB.

## Release evidence
Record commit, Node version, host OS/architecture, Xray version/checksum, exact Mihomo/sing-box/v2rayN versions and cores, passed transport/client pairs, tests not run, and known quota/hosting limits.
Never claim all clients supported or exact quota unless evidence proves it.
