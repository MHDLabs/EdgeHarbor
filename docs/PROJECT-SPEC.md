# Product Specification

Status: approved planning baseline. Last reviewed 2026-12-07.

## Product
EdgeHarbor is the product and repository name.
A self-hosted single-node VLESS gateway with one administrator and multiple subscribers. Node.js is the control plane. Official Xray-core is the only proxy data plane.

## Scope
- One Node process, one Xray process, one SQLite database on persistent storage.
- VLESS only, with XHTTP and WebSocket transports.
- TLS on public endpoints, terminated at trusted ingress.
- UDP DNS on port 53 only.
- One local administrator. No roles, teams, public registration, or multi-tenancy.
- Multiple subscriber records, each with a separate UUID and independent subscription token.
- Admin dashboard, subscriber management, endpoint manager, Xray status, subscriptions, read-only subscriber portal, and backup/restore.
- Optional Cloudflare Worker forwarder in a later phase.

## Subscriber
Fields: display name, generated UUID, separate random subscription token, optional quota in bytes, optional UTC expiry, operator-controlled enabled flag, upload/download byte counters.
UUID is encrypted at rest. Subscription tokens are high-entropy secrets; only their hashes are stored.
Subscribers cannot self-register or change credentials/settings.

## Quota and expiry
Quota NULL means unlimited; zero means blocked. Usage is lifetime since the last explicit reset. No automatic daily/monthly reset. Xray stats are sampled every 10 seconds. When sampled usage reaches quota, the user is removed from the set allowed to establish new connections.
This is not an exact hard cap: traffic can pass between polls and on existing sessions. Never claim immediate session termination or exact per-byte enforcement.
Expiry is evaluated in UTC. Manual disable takes precedence over expiry/quota reactivation.

## Client compatibility
- VLESS URI/Base64 subscription.
- sing-box JSON: WebSocket only. Current documented sing-box V2Ray transports do not include XHTTP.
- Mihomo YAML: WebSocket and XHTTP, subject to exact version and real traffic tests.
- v2rayN compatibility depends on selected core; test Xray core and sing-box core separately.
Never emit XHTTP in sing-box output while upstream docs do not support it.

## Endpoints
Primary endpoint comes from PUBLIC_BASE_URL. Optional secondary endpoints are manually entered and refer to the same Xray origin. Fields: label, hostname/IP, port 443, TLS server name, Host header, enabled state.
No scanner, ping, speed test, auto-discovery, external preferred-IP catalog polling, or arbitrary endpoint fetch.

## Administrator dashboard
Show subscriber totals by state, traffic usage, Xray process status/version, public endpoints, and redacted security-relevant audit events. Never show full credentials or destination browsing history.

## Subscriber portal
Token-protected, read-only. Shows label, state, usage/remaining traffic, expiry, QR code, and copy actions for supported subscription outputs. No admin controls or third-party analytics/fonts.

## Xray manager
Use the official pinned binary, verify SHA-256, generate config from trusted records, test candidate config, write atomically, keep last known-good config, and keep the gRPC API on loopback. No raw JSON editor or floating latest auto-update.

## Cloudflare Worker
Optional later connector for one fixed, reviewed HTTP/WebSocket forwarder to one origin. It forwards only /ws and /xhttp, denies admin/setup/API/portal/subscription paths, and does not run Xray or store users/stats. Token encrypted at rest, least-privilege API permissions. No DNS/zone/firewall management, arbitrary script upload, or keep-alive tricks.

## Environment variables
- PORT: platform listener; local default 3000.
- DATA_DIR: persistent SQLite/runtime directory; local default ./data.
- PUBLIC_BASE_URL: required canonical HTTPS origin; no path or trailing slash.
- APP_ENCRYPTION_KEY: required 32-byte base64 AES-256-GCM key.
- SETUP_TOKEN: required only for first admin setup; remove after setup.
No HOST-derived public URLs and no other user-facing flags in v1.

## Fixed values
WebSocket path /ws; XHTTP path /xhttp; Xray API loopback-only; stats poll 10 seconds; public TLS required; public port 443; DNS UDP 53 only; no automatic quota reset; no device limit.

## State precedence
archived > operator-disabled > expired > quota-exceeded > active. Only active users belong in Xray.

## Legacy migration
Old UUID environment variable may be offered for one-time import after explicit operator confirmation. Old usage cannot be migrated. Legacy preferred-address variables are removed from runtime contract; endpoint management replaces them. Old links change. Keep original source attribution.

## Explicit non-goals
No protocols/transports beyond VLESS/XHTTP/WS; no REALITY, Vision, VMess, Trojan, Shadowsocks, SOCKS, WireGuard, gRPC transport, arbitrary UDP; no multi-node/cluster/load balancing; no multiple admins or public registration; no payments/billing/Telegram bots; no scanners or endpoint discovery; no unverified device limits; no automatic quota reset; no raw Xray JSON or arbitrary shell; no plugin system; no analytics/telemetry/external fonts; no synthetic traffic to evade hosting policies.

## Approved implementation baseline

- Reference host environment: Linux with durable local storage, executable official Xray binary, public HTTPS ingress, WebSocket upgrade support, and streaming HTTP forwarding. The application remains host-neutral; a provider is not declared supported until owner-led acceptance proves these requirements.
- Runtime: Node.js 26.x is the primary LTS target. Node.js 24.x is the minimum compatibility line. Node 26 is the default development/runtime recommendation.
- SQLite driver: better-sqlite3 13.2.0, locked in package-lock.json. Do not use the release-candidate built-in node:sqlite API.
- Initial capacity planning target: 50 subscriber records and 10 concurrent sessions. These are sizing and test assumptions, not enforced account or connection limits and not a performance guarantee.
- Administrator interface and subscriber portal are Persian (fa-IR), RTL, and self-hosted. No remote fonts, frameworks, analytics, or UI assets.
- Legacy UUID migration is opt-in during first setup. The old UUID can become the first subscriber's credential; old usage counters are not imported, and old subscription links are invalidated.
- The administrator can change their password while authenticated. Changing it revokes all active sessions. Emergency recovery is available only through the local admin:reset-password command; no public password-reset route exists.
- Backups are manual, encrypted files downloaded from and restored through the admin interface. The backup encryption key is derived from APP_ENCRYPTION_KEY and is never embedded in the backup. No cloud backup target is included in v1.
- Cloudflare Worker remains optional and is implemented only after the direct origin features are complete.
- Supported profile targets remain: generic VLESS URI/Base64, Mihomo (XHTTP and WebSocket), and sing-box (WebSocket only). v2rayN/v2rayNG support is recorded only for exact tested core/client versions.

## Release boundary
Real deployment, both transport paths, client interoperability, persistence after redeploy, and backup recovery are verified by the project owner during final Phase 7 acceptance. Until then, these are requirements, not claimed capabilities.

Both transports must pass real traffic tests. Subscriber lifecycle and stats must persist across restart. Quota behavior must be accurately represented. Client profile import tests, admin/subscriber isolation, database restore, and a clean security review are required.