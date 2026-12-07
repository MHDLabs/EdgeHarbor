# Architecture

Status: approved planning architecture. Deployment-specific behavior remains subject to final user-led acceptance in Phase 7. Last reviewed 2026-12-07.

## 1. Runtime topology

    Client HTTPS/WSS
      -> trusted host TLS ingress
      -> Node.js public HTTP listener
         -> /admin/* and /api/admin/*: administrator application
         -> /portal/*: subscriber portal
         -> /sub/*: subscription generator
         -> /ws: WebSocket upgrade proxy to Xray loopback WS inbound
         -> /xhttp: streaming HTTP proxy to Xray loopback XHTTP inbound
         -> SQLite at DATA_DIR/application.sqlite
         -> official Xray-core child process
         -> local Xray gRPC API at 127.0.0.1 only

    Optional later:
    Cloudflare Worker -> approved /ws and /xhttp paths -> configured origin -> Node -> Xray

Only Node's public listener binds to the platform PORT. Xray inbounds and its gRPC API bind to loopback. No private listener binds to 0.0.0.0.

## 2. Ingress and transport requirements

XHTTP is HTTP-based streaming, not a WebSocket stream. It must not be sent through a WebSocket-only handler.

Node must preserve method, path, query, content type, required headers, body streaming, backpressure, cancellation, disconnect, timeout, and error semantics. It must not buffer an entire stream or permit unbounded memory growth. WebSocket upgrades use a separate path. Unknown paths and malformed upgrades are rejected.

The initial test target is an HTTP/1.1 streaming proxy to Xray's loopback XHTTP inbound and a separate WebSocket upgrade proxy to the loopback WS inbound. Exact XHTTP mode and ALPN must be proven through the selected host ingress; do not assume h2 or h3 survives an arbitrary host proxy.

Implementation requirement: final user-led acceptance in Phase 7 must prove that a real Mihomo XHTTP client and a real WebSocket client carry bidirectional application traffic through public TLS ingress, Node, and Xray. If streaming breaks or needs unsafe buffering, revise the architecture. Do not write a custom XHTTP protocol implementation.

## 3. Node responsibilities

Node owns first-run setup, admin sessions, subscriber CRUD/state, endpoint records, subscription rendering, subscriber portal, Xray lifecycle/config, Xray API calls, usage reconciliation, quota/expiry decisions, logs/audit events, and the later Cloudflare connector.

Node does not implement VLESS parsing, XHTTP, TCP destination dialing, arbitrary UDP forwarding, protocol encryption/obfuscation, or another proxy engine.

Use built-in http, crypto, fs, path, child_process where appropriate. Reuse existing ws for WebSocket if still needed. Do not add a web framework, ORM, frontend framework, or reverse proxy dependency unless the smallest safe design requires it and a test demonstrates why.

## 4. Xray binary and configuration

- Official Xray release artifacts only.
- Pin exact version and host OS/architecture in a tracked manifest.
- Verify SHA-256 against official release metadata before execution.
- Never download or execute floating latest.
- Store binary under a controlled runtime directory.
- Fail closed on download, checksum, extraction, or config-test failure.
- Run child processes with fixed executable paths and argument arrays, never shell strings assembled from user input.

Generate config from trusted records: VLESS WS inbound, VLESS XHTTP inbound, stats and per-user policies, local API services, and DNS-only UDP policy. No public API, arbitrary user inbounds/outbounds/rules, or raw user config.

Each Xray user gets a stable opaque internal stats identifier in Xray user metadata. It must not be a personal email address or contain personal data.

## 5. Applying config and users

1. Build candidate config from database state.
2. Validate generated values.
3. Write a restrictive temporary file.
4. Run Xray config-test.
5. On failure, keep the last known-good config.
6. Atomically replace active config.
7. Restart only when required.
8. Confirm process/API health before reporting success.

For user add/remove, use documented local HandlerService only after proving the exact command path. Database is authoritative; rebuild active Xray users from DB after restart. Never report success before Xray confirms. If DB and Xray diverge, reconcile and show degraded state.

## 6. Xray traffic statistics

Enable stats and required per-user uplink/downlink policy. Query StatsService counters:
- user>>>{internal-id}>>>traffic>>>uplink
- user>>>{internal-id}>>>traffic>>>downlink

For every poll:
- If current counter is not lower than last, add the difference.
- If current counter is lower, treat it as a reset and add the current value.
- Persist totals and last counters in one database transaction.
- If stats are unavailable, mark accounting degraded; do not reset usage.
- Stats failure never unblocks expired or quota-exceeded users.

A crash between Xray counter updates and database polling can lose an uncollected delta. Do not promise exact per-packet accounting or a mathematically exact hard quota.

## 7. SQLite and persistence

- Database: DATA_DIR/application.sqlite.
- WAL mode and foreign keys enabled.
- Parameterized SQL for user data.
- Numbered transactional schema migrations.
- Restrictive file permissions.
- One application writer; multiple replicas unsupported.
- DATA_DIR must be durable. Ephemeral storage is not production-ready.
- Use the pinned better-sqlite3 13.2.0 driver; do not require a release-candidate built-in SQLite API.

Start with only needed records: admin credentials, session token hashes, subscribers and encrypted UUIDs, endpoints, cumulative usage/last counters, audit events, migration version, and later Cloudflare account/deployment metadata. Avoid generic settings stores, event sourcing, ORM, or plugin schemas without need.

## 8. Backup and restore

Backup includes SQLite and an app/Xray version manifest. Runtime Xray config is regenerated from DB. Backups remain sensitive.

Restore: stop writers, validate backup and manifest, restore atomically, verify schema and encryption key, regenerate/test Xray config, start Xray and reconcile users, then prove a known subscriber connects. No cloud backup service in v1.

## 9. Authentication and secrets

- Password-specific KDF, never plain SHA-256.
- Random session tokens; store hashes only.
- Cookies: HttpOnly, Secure behind HTTPS, SameSite=Strict.
- CSRF protection and login rate limits.
- UUIDs and Cloudflare tokens encrypted at rest using APP_ENCRYPTION_KEY.
- Subscription tokens are independent and only hashes are stored.
- Never log credentials.

## 10. HTTP route groups

| Route | Access | Purpose |
|---|---|---|
| /setup | Only before admin exists; SETUP_TOKEN | First admin |
| /admin/* | Admin session | Management UI |
| /api/admin/* | Admin session and CSRF | Admin actions |
| /portal/:token | Subscriber bearer token | Read-only portal |
| /sub/:token | Subscriber bearer token | Subscription output |
| /ws | VLESS client | WebSocket proxy |
| /xhttp | VLESS client | Streaming HTTP proxy |
| /healthz | Public minimal response | Liveness only |

Unknown paths return 404. Health must distinguish app liveness from Xray readiness. HTTP 200 alone does not prove proxy functionality.

## 11. Cloudflare Worker boundary

Later Worker is one fixed reviewed edge forwarder to one configured origin. Forward only /ws and /xhttp. Deny /admin, /api, /setup, /portal, /sub, and unknown paths. No VLESS parsing, user database, UUID issuance, stats, quotas, or user-supplied code. Origin Xray remains authoritative. Store Cloudflare token encrypted and use documented Workers Scripts and Secrets APIs. No DNS/zone/firewall/unrelated Worker management.

## 12. Process lifecycle and deployment

Startup opens DB, applies migrations, validates encryption key, starts/checks Xray, then marks readiness. SIGTERM/SIGINT stops new work, closes HTTP and proxy streams where possible, stops Xray cleanly, and closes SQLite. Xray restart backoff is bounded. Failed restart preserves DB and last known-good config.

Baseline: Linux, Node.js 26.x primary LTS and Node.js 24.x minimum compatibility, executable pinned Xray, durable DATA_DIR, public HTTPS ingress with WebSocket upgrades and streaming HTTP, required outbound network, sufficient resources. The initial sizing assumption is 50 subscribers and 10 concurrent sessions; it is not a hard cap or capacity guarantee.

Enzonic Node.js Hosting and Enzonic Deploy are separate products. Do not assume persistence/process/idle semantics are interchangeable. Enzonic Deploy free server mode documents idle sleep. Do not bypass it using synthetic traffic. A host is supported only after current terms, executable permissions, durability, and streaming behavior are verified.

## 13. Failure behavior

DB errors fail closed for authentication and user changes. Config-test failure preserves prior config. Xray API errors trigger reconciliation and are not success. Missing endpoint data returns explicit error, never a fake node. Invalid subscription token returns generic not-found. Stats errors mark accounting degraded and never reset totals. Worker errors do not affect the origin.
