# Architecture

Status: Enzonic-first planning architecture. Host-dependent components remain gated on evidence. Last reviewed 2026-12-07.

## 1. Runtime topology

Target: one Enzonic Deploy Free Server Mode instance.

    Client HTTPS / WSS
      -> Enzonic public HTTPS ingress
      -> one Node.js Server Mode listener on the platform-assigned port
         -> /admin/* and /api/admin/*: administrator application
         -> /portal/*: subscriber portal
         -> /sub/*: subscription generator
         -> /ws: WebSocket path (upgrade support documented; real traffic must be tested)
         -> /xhttp: HTTP streaming path (not yet verified through ingress)
         -> remote managed database over TLS (engine/client not yet selected)
         -> optional Xray child process (only after Enzonic execution compatibility is proven)
              -> private loopback inbounds and local gRPC API only

    Optional later:
    Cloudflare Worker -> approved /ws and /xhttp paths -> Enzonic public origin

Do not create a VPS topology. No root-owned service, systemd unit, Docker daemon, direct public port 443 listener, or second public listener is part of the Enzonic target.

## 2. Enzonic ingress and runtime boundary

Enzonic documents Server Mode for apps that listen on a port and explicitly names WebSocket servers. Free Server Mode currently provides one instance with a 512 MB memory allowance. Public HTTPS and custom/free subdomains are managed by Enzonic.

Requirements:
- Use the port assigned by the platform. Confirm the exact environment variable and bind requirements from the actual Enzonic project/build output; do not hardcode 3000 or 443.
- The Node app must be the one public listener. TLS is terminated at the trusted Enzonic ingress.
- Do not assume multiple public listeners, direct raw TCP/UDP ingress, root permissions, systemd, Docker, or arbitrary OS package installation.
- Enzonic Deploy's public docs do not specify a durable local volume. Treat deployment-local files as ephemeral unless the provider explicitly documents otherwise.
- Environment variables are stored separately by production/preview/development environment. Keep secrets out of the repository and previews.
- Server Mode's 15-minute idle sleep is explicitly deferred. Do not send synthetic requests or implement keep-alive behavior to defeat it.

## 3. Network and transport requirements

### WebSocket

WebSocket server applications are explicitly named by Enzonic as a Server Mode use case. The real WSS upgrade must be tested through the public host ingress. Confirm path, headers, early-data behavior, bidirectional streaming, disconnection, and backpressure. Do not claim success based only on a generic HTTP endpoint.

### XHTTP

XHTTP is HTTP-based streaming, not a WebSocket stream. It must preserve method, path, query, content type, required headers, body streaming, backpressure, cancellation, disconnect, timeout, and error semantics.

The Deploy documentation does not establish that HTTP streaming, HTTP/2, ALPN, or XHTTP-specific behavior is transparently forwarded. Treat XHTTP as unverified. If it fails, do not buffer the complete request in memory and do not implement a custom XHTTP protocol. Stop and present measured evidence for a product decision.

### Outbound connections

The existing and planned proxy behavior may require outbound destination TCP and DNS UDP. Enzonic's Deploy docs do not publish a complete egress policy for these socket types. Verify TCP and UDP independently on the actual target. Do not borrow networking guarantees from Enzonic VPS, Node.js Hosting, or game-server hosting.

## 4. Node responsibilities

Node owns first-run setup, admin sessions, subscriber CRUD/state, endpoint records, subscription rendering, subscriber portal, data-plane lifecycle when permitted, usage reconciliation, quota/expiry decisions, logs/audit events, and the later Cloudflare connector.

Node is not an alternate proxy core. It must not become an unreviewed custom VLESS parser, XHTTP implementation, TCP destination dialer, or arbitrary UDP forwarder as a workaround for Xray incompatibility.

Use only capabilities actually available in Enzonic's runtime. Do not require systemd, root, Docker, a local package manager, or a persistent local data directory.

## 5. Xray binary and process compatibility gate

Official Xray-core remains the selected sole proxy data plane in the approved design, but Enzonic Deploy does not publicly document arbitrary binary execution or Node child-process supervision.

Before implementation, prove:
- The pinned official release matches the actual runtime OS and architecture.
- The binary can be packaged and executed in Server Mode.
- Node may spawn, monitor, and stop the process.
- Required config/runtime files can be created safely.
- Xray can bind only to loopback for private inbounds and its gRPC API.
- Node plus Xray fit inside the 512 MB allowance at the planned load.
- Process shutdown, crash, redeploy, and recovery are compatible with Enzonic lifecycle behavior.

If any of these remain unknown or fail, stop and request an explicit product-owner decision. Never silently switch to a custom Node proxy implementation or a VPS.

If approved, preserve these Xray rules:
- Official release artifacts only; pin exact version and OS/architecture.
- Verify SHA-256 before execution; never download floating latest.
- Fixed executable path and argument array; never build a shell command from user data.
- Loopback-only API and private inbounds.
- Generate configuration from trusted records, validate before applying, preserve last-known-good state, and confirm process/API health before reporting success.

## 6. Data persistence

Production records must use a durable remote database. Deploy does not document persistent local-volume storage.

Enzonic Databases currently lists libSQL over HTTPS and PostgreSQL with TLS endpoints. Evaluate libSQL first as the closest managed fit to the previous SQLite model; use PostgreSQL if the remote libSQL client/transaction behavior is unsuitable. The exact engine and client remain open.

Do not use better-sqlite3 against a remote libSQL endpoint. It is a local SQLite driver. Do not use DATA_DIR or a local SQLite file as the authoritative database. Any temporary runtime files are disposable.

The Enzonic Databases free tier currently documents 10 databases, 3 GB per database and 10 GB total storage, 0.25 vCPU / 512 MB compute, TLS hostnames, daily backups retained for one day, and scale-to-zero after five minutes without connections. The five-minute database sleep is a separate deferred issue; do not add artificial activity.

## 7. Applying subscriber state

The database remains the source of truth. If Xray is approved and available:
1. Build candidate configuration from validated database state.
2. Validate generated values.
3. Write only to an allowed temporary/runtime location.
4. Run Xray config-test.
5. Keep the last known-good config if validation fails.
6. Apply changes through documented Xray APIs where supported.
7. Confirm Xray state before reporting success.
8. Reconcile from the durable database after process restart or redeploy.

If the host lifecycle cannot safely supervise Xray or retain runtime state, stop and report the constraint rather than faking success.

## 8. Traffic statistics and quota

If Xray StatsService passes the host gate, sample per-user uplink/downlink counters every 10 seconds and persist deltas to the selected remote database transactionally.

A failed stats call marks accounting degraded; it must not reset usage or reactivate users. A process/deploy interruption may lose an uncollected counter delta. Do not promise exact per-packet accounting or a mathematically exact hard quota.

## 9. Authentication and secrets

- Password-specific KDF, never plain SHA-256.
- Random session tokens; store hashes only.
- Cookies: HttpOnly, Secure behind HTTPS, SameSite=Strict.
- CSRF protection and login rate limits.
- UUIDs encrypted at rest using APP_ENCRYPTION_KEY.
- Subscription tokens are independent and only hashes are stored.
- Keep APP_ENCRYPTION_KEY, SETUP_TOKEN, database credentials, and provider tokens in Enzonic environment variables.
- Never assume local shell access for emergency recovery; define recovery through an owner-approved supported deployment mechanism.
- Never log credentials.

## 10. HTTP route groups

| Route | Access | Purpose |
|---|---|---|
| /setup | Only before admin exists; SETUP_TOKEN | First admin |
| /admin/* | Admin session | Management UI |
| /api/admin/* | Admin session and CSRF | Admin actions |
| /portal/:token | Subscriber bearer token | Read-only portal |
| /sub/:token | Subscriber bearer token | Subscription output |
| /ws | VLESS client | WebSocket path, subject to real ingress test |
| /xhttp | VLESS client | HTTP streaming path, subject to ingress proof |
| /healthz | Public minimal response | Application liveness only |

Unknown paths return 404. Health must distinguish app liveness from data-plane readiness. HTTP 200 alone does not prove proxy functionality.

## 11. Cloudflare Worker boundary — DEFERRED (not approved v1 work)

DEFERRED 7 Dec 2026 (docs/DECISIONS.md D-29; ROADMAP Phase 6). The following boundary is retained only as the deferred design record. Do not implement it as v1 work.

Later Worker is one fixed reviewed edge forwarder to one configured origin. Forward only explicitly approved paths. Deny /admin, /api, /setup, /portal, /sub, and unknown paths. No VLESS parsing, user database, UUID issuance, stats, quotas, or user-supplied code. Origin remains authoritative. Never use Worker to bypass Enzonic sleep, resource, network, or acceptable-use rules.

## 12. Process lifecycle and deployment

The Node application is the primary Server Mode process. It must start on the platform-assigned port and handle the host's documented process lifecycle. Do not add systemd or a second public listener.

If Xray child-process support is proven and approved, Node may supervise exactly the required pinned process with bounded restart behavior and graceful shutdown. Otherwise, implementation must stop for a product-owner decision.

The app must be restart/redeploy safe because Enzonic deployments are immutable and can be rolled back. Durable application state belongs in the remote managed database, not the deployment bundle or assumed local disk.

## 13. Failure behavior

Database errors fail closed for authentication and user changes. Config-test failure preserves prior known-good config. Xray API/process errors are not success. Missing endpoint data returns explicit error, never a fake node. Stats errors mark accounting degraded and never reset totals. Worker errors do not affect the origin.
