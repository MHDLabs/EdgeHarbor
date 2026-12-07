# Product Specification

Status: approved product direction; Enzonic compatibility gates remain open. Last reviewed 2026-12-07.

## Product mission

EdgeHarbor is the independent MHDLabs evolution of the original CFnew Node.js fork. The goal is to make the existing project more capable, dependable, secure, and professionally maintained while keeping its identity and useful inherited behavior.

**Primary deployment target: Enzonic Deploy Free (Hobby), using Server Mode.**

EdgeHarbor is not a generic Linux/VPS installation framework and is not intended to become a 3x-ui-style panel that assumes root access, systemd, Docker, direct public port binding, or complete control of a server. The application and its features must fit the managed Enzonic Deploy web-app environment.

## Product shape

- One Enzonic Deploy project and one Server Mode instance.
- One Node.js application listener, one administrator, multiple subscribers.
- VLESS only.
- WebSocket is the first transport to validate through Enzonic HTTPS ingress.
- XHTTP is a desired transport, conditional on proven streaming behavior through the ingress.
- UDP DNS on port 53 remains conditional on verified outbound UDP support.
- Admin dashboard, subscriber management, subscription generation, read-only subscriber portal, endpoint management, operational status, and backup/recovery remain product features, but they must use platform-compatible services.
- Optional Cloudflare Worker forwarder remains a later, separate feature.

## Enzonic Deploy target contract

Target console: https://deploy.enzonic.com/new

Current published Free-plan facts relevant to design:
- Server Mode: one instance, 512 MB memory.
- Server Mode is intended for apps that listen on a port; Enzonic explicitly names WebSocket servers as an example.
- HTTPS, environment variables, build/runtime logs, previews and rollback are included.
- 150 GB monthly bandwidth and 3,000 build minutes per month.
- One concurrent build and 30 retained deployments per project.
- One-day runtime-log retention is listed in the detailed plan comparison.
- A Free Server Mode instance sleeps after 15 minutes without requests. The project owner has explicitly deferred this problem. It is not a v1 implementation objective, and synthetic requests or keep-alive traffic must never be added to evade it.

The platform uses an immutable deployment model. Do not assume a local writable directory persists across deployments. Enzonic's public Deploy material does not specify a persistent volume for application data.

## Runtime and networking

- Deploy as a Server Mode application, not as a Functions-only app. The app needs a persistent listener and the documented WebSocket upgrade path.
- Use the listener port assigned by Enzonic. The exact variable name and bind requirements must be read from current project/build output; do not hardcode 3000 or 443.
- Public HTTPS/TLS is terminated by the platform ingress. Do not build a dependency on binding a public TLS socket or public port 443 inside the application.
- WebSocket upgrade is documented. Real WSS handshake and bidirectional traffic must be tested on the actual deployment.
- No public raw TCP/UDP ingress capability is documented for Deploy.
- Outbound raw TCP destination connections and UDP DNS sockets are not documented as unrestricted. They remain unverified until tested.
- HTTP streaming, XHTTP transport semantics, buffering, cancellation, backpressure, HTTP/2 and ALPN pass-through are not documented in enough detail to claim support.
- Enzonic Deploy and Enzonic Node.js Hosting are separate products. Do not borrow storage, networking, runtime, or process claims from the latter or from Enzonic game/VPS hosting.

## Data persistence and database choice

Production records must live in a durable managed database, not in an assumed persistent local SQLite file.

Enzonic Databases is a separate product. Its current free-plan documentation lists TLS endpoints and managed engines including libSQL over HTTPS and PostgreSQL, with 10 free databases, 3 GB per database and 10 GB total storage, 0.25 vCPU / 512 MB compute, and daily backups retained for one day. Free databases sleep after five minutes without connections but retain their data.

Database choice is **not yet locked**:
- First evaluate Enzonic-managed libSQL over HTTPS as the closest managed option to the prior SQLite data model.
- Evaluate PostgreSQL if the libSQL client/transaction model is unsuitable.
- Do not assume better-sqlite3 can connect to a remote libSQL service. It is a local SQLite driver.
- Do not implement persistence against the Deploy filesystem.
- The exact remote client, transaction semantics, migration path, and backup/restore behavior require a separate documented decision before implementation.

## Xray-core compatibility gate

Official Xray-core remains the selected proxy data-plane direction in the existing product plan. It is not yet a verified Enzonic capability.

Before implementing Xray integration, verify all of the following against Enzonic Deploy:
- The deployment can include and execute the official pinned Xray binary for the runtime OS/architecture.
- The Node Server Mode process is allowed to launch and supervise the Xray child process.
- Runtime files needed for the executable/config can be created with suitable permissions.
- Xray can bind only to loopback for its private inbounds and gRPC API.
- Node and Xray together fit within the 512 MB Server Mode allowance under the target workload.
- The service can shut down and recover cleanly under the host's process lifecycle.

If any requirement fails or remains unverified, stop and present the evidence to the project owner. Do not silently switch to a custom Node VLESS/TCP/UDP implementation or to a VPS deployment.

> Phase 2 note (7 Dec 2026): the Xray integration was implemented as LOCAL PROOF ONLY under the mission authorization recorded in docs/DECISIONS.md D-30, without any Enzonic verification. This does not satisfy the gate above for production: every item above remains unverified on Enzonic, and the gate must still be cleared by an owner deployment before any production claim. See docs/DECISIONS.md §7.4 and docs/ARCHITECTURE.md §14.

## Subscriber

Fields: display name, generated UUID, separate random subscription token, optional quota in bytes, optional UTC expiry, operator-controlled enabled flag, upload/download byte counters.

UUID is encrypted at rest. Subscription tokens are high-entropy secrets; only their hashes are stored. Subscribers cannot self-register or change credentials/settings.

## Quota and expiry

Quota NULL means unlimited; zero means blocked. Usage is lifetime since the last explicit reset. No automatic daily/monthly reset. Xray stats are sampled every 10 seconds, if Xray and its stats API pass the host compatibility gate. When sampled usage reaches quota, the user is removed from the set allowed to establish new connections.

This is not an exact hard cap: traffic can pass between polls and on existing sessions. Never claim immediate session termination or exact per-byte enforcement.

Expiry is evaluated in UTC. Manual disable takes precedence over expiry/quota reactivation.

## Client compatibility

- VLESS URI/Base64 subscription.
- sing-box JSON: WebSocket only. Current documented sing-box V2Ray transports do not include XHTTP.
- Mihomo YAML: WebSocket first; XHTTP only after host streaming and exact-version tests.
- v2rayN compatibility depends on selected core; test exact core/client versions.
- No client is supported by a marketing claim alone. Each supported pair needs a successful profile import and real bidirectional traffic test. The current matrix, with evidence and unknowns, is docs/COMPATIBILITY.md; sing-box + XHTTP is Unsupported by upstream documentation, and Mihomo XHTTP requires >= 1.19.22.

## Endpoints

Primary endpoint comes from PUBLIC_BASE_URL. Optional secondary endpoints are manually entered and refer to the same Enzonic-hosted origin. Fields: label, hostname/IP, public HTTPS port, TLS server name, Host header, enabled state.

Do not assume that arbitrary endpoint ports can be exposed by Enzonic Deploy. Client-facing endpoints must use the public ingress and port/domain arrangement actually provided by the platform.

No scanner, ping, speed test, auto-discovery, external preferred-IP catalog polling, or arbitrary endpoint fetch.

## Administrator dashboard

Show subscriber totals by state, traffic usage, application health, data-plane status when available, public endpoints, and redacted security-relevant audit events. Never show full credentials or destination browsing history.

## Subscriber portal

Token-protected, read-only. Shows label, state, usage/remaining traffic, expiry, QR code, and copy actions for supported subscription outputs. No admin controls or third-party analytics/fonts.

## Environment variables

- PORT: expected platform-assigned listener port; verify the exact Enzonic variable before implementation.
- PUBLIC_BASE_URL: required canonical public HTTPS origin; never derive it from request headers.
- DATABASE_URL: connection URL for the selected Enzonic-managed persistent database; exact scheme depends on the approved driver.
- APP_ENCRYPTION_KEY: required 32-byte base64 AES-256-GCM key.
- SETUP_TOKEN: required only for first admin setup; remove after setup.
- DATA_DIR is not a persistent data contract. Any temporary runtime directory must be treated as ephemeral unless Enzonic explicitly documents otherwise.

No arbitrary provider-specific flags or secrets in source control.

## Fixed values and state rules

WebSocket path /ws; XHTTP path /xhttp, subject to ingress support; Xray API loopback-only; stats poll 10 seconds if supported; public TLS required; DNS UDP 53 only if outbound UDP works; no automatic quota reset; no device limit.

State precedence: archived > operator-disabled > expired > quota-exceeded > active. Only active users belong in the proxy data plane.

## Legacy migration

The original CFnew implementation and useful behavior are the product's starting point. Audit inherited features before removing them. The old UUID environment variable may be offered for one-time import after explicit operator confirmation. Old usage cannot be migrated unless its origin and accuracy are proven. Keep source attribution and inherited license obligations.

## Cloudflare Worker

DEFERRED 7 Dec 2026 (docs/DECISIONS.md D-29; ROADMAP Phase 6) — optional future scope only, not approved v1 work. The design below is retained as a deferred record.

Optional later connector for one fixed, reviewed HTTP/WebSocket forwarder to one origin. It is not an Xray server and must not bypass Enzonic host restrictions or sleep/usage rules.

## Explicit non-goals

No protocols/transports beyond the approved VLESS/WebSocket/XHTTP scope; no REALITY, Vision, VMess, Trojan, Shadowsocks, SOCKS, WireGuard, gRPC transport, or arbitrary UDP; no multi-node/cluster/load balancing; no multiple admins or public registration; no payments/billing/Telegram bots; no scanners or endpoint discovery; no unverified device limits; no automatic quota reset; no raw Xray JSON or arbitrary shell; no plugin system; no analytics/telemetry/external fonts; no synthetic traffic to evade hosting policies; no generic VPS installation and no systemd/Docker requirement.

## Release boundary

Real deployment, WebSocket/XHTTP traffic, client interoperability, persistence after redeploy, process lifecycle, host compliance, and backup recovery must be verified by the project owner during final acceptance. Until then, they are requirements or open gates, not claimed capabilities.
